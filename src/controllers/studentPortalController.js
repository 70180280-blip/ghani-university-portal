/**
 * Student Portal Controller
 * 
 * Handles all academic modules for authenticated students:
 * - Live Dashboard Tiles & Counters
 * - My Results (detailed breakdowns & SGPA chart)
 * - Attendance Report (course breakdown, monthly chart, calendar drilldown)
 * - Interim Transcript (web view & PDF generation)
 * - Registered Courses
 * - My Timetable (today's events live counter)
 * - Degree Audit
 * - Personal Details
 * - Admit Card (web view & PDF generation)
 */

const db = require('../db/pool');
const universityConfig = require('../../config/university');
const {
  calculateSemesterGPA,
  calculateCumulativeGPA,
  calculateAttendanceMetrics,
  calculateAbsencesAllowed
} = require('../utils/calculations');
const pdfService = require('../services/pdfService');
const {
  extractBatchKey,
  extractBatchFromText,
  extractBatchFromInstruction,
  filterRowsByStudentBatch,
  filterTimetableRowsByStudentBatch
} = require('../utils/batch');

/**
 * Safely resolve student session or user, refreshing fresh data from DB
 */
async function resolveStudent(req) {
  let student = req.session?.student || req.user;
  if (!student || !student.id) return null;
  try {
    const [rows] = await db.query(
      'SELECT s.*, p.name as program_name, p.total_credit_hours as total_ch_required FROM students s LEFT JOIN programs p ON s.program_code = p.code WHERE s.id = ?',
      [student.id]
    );
    if (rows.length > 0) {
      student = { ...student, ...rows[0] };
      if (req.session) req.session.student = student;
    }
  } catch (e) {
    console.warn('[Student Portal] resolveStudent warning:', e.message);
  }
  return student;
}

/**
 * Find official uploaded Exam Hall Slip(s) for a student, prioritizing exact student_id & registration_no matches
 * before roll_number or full name + father's name matches (prevents collisions between students sharing a name).
 */
async function findBestExamHallSlips(student) {
  const regUpper = String(student.registration_no || '').toUpperCase().trim();
  const nameUpper = String(student.name || '').toUpperCase().trim();
  const fatherUpper = String(student.father_name || '').toUpperCase().trim();
  const [slips] = await db.query(`
    SELECT * FROM exam_hall_slips
    WHERE student_id = ?
       OR (UPPER(TRIM(registration_no)) = ? AND (student_id IS NULL OR student_id = ?))
       OR (UPPER(TRIM(roll_number)) = ? AND (student_id IS NULL OR student_id = ?))
       OR (UPPER(TRIM(student_name)) = ? AND (? = '' OR UPPER(TRIM(father_name)) = ?) AND (student_id IS NULL OR student_id = ?))
    ORDER BY
      CASE
        WHEN student_id = ? THEN 0
        WHEN UPPER(TRIM(registration_no)) = ? THEN 1
        WHEN UPPER(TRIM(roll_number)) = ? THEN 2
        ELSE 3
      END,
      semester_number DESC,
      id DESC
  `, [
    student.id,
    regUpper, student.id,
    regUpper, student.id,
    nameUpper, fatherUpper, fatherUpper, student.id,
    student.id, regUpper, regUpper
  ]);

  return filterRowsByStudentBatch(slips || [], student.batch).filter(sl => {
    if (sl.student_id && Number(sl.student_id) !== Number(student.id)) return false;
    const slipReg = String(sl.registration_no || '').toUpperCase().trim();
    const slipRoll = String(sl.roll_number || '').toUpperCase().trim();
    if (regUpper && slipReg && slipReg !== regUpper && slipReg !== slipRoll && Number(sl.student_id) !== Number(student.id)) {
      return false;
    }
    return true;
  });
}

/**
 * Resolve student's effective current semester & complete registered courses cleanly by combining:
 * 1) All courses from uploaded GPA / results across every semester (the courses forming the student's GPA)
 * 2) Official uploaded Exam Hall Slip courses (ongoing/exam semester courses)
 * 3) Any explicit rows in enrollments or program timetable
 */
async function resolveEffectiveSemesterAndCourses(student, semesterList = [], admitSlips = []) {
  const maxResultSem = (semesterList || []).reduce((mx, s) => Math.max(mx, Number(s.semester_number) || 0), 0);
  const maxSlipSem = (admitSlips || []).reduce((mx, sl) => Math.max(mx, Number(sl.semester_number) || 0), 0);
  const effectiveSemester = Math.max(Number(student.current_semester) || 1, maxResultSem, maxSlipSem);

  let catalogMap = new Map();
  try {
    const [catalog] = await db.query('SELECT code, title, credit_hours, lecture_hours, lab_hours, department FROM courses');
    catalogMap = new Map((catalog || []).map(c => [String(c.code || '').toUpperCase().trim(), c]));
  } catch (e) { }

  const merged = new Map();
  const upsertCourse = (semNum, rawCode, entry) => {
    const code = String(rawCode || '').trim();
    if (!code) return;
    const sem = Number(semNum) || 1;
    const key = `${sem}:::${code.toUpperCase()}`;
    const meta = catalogMap.get(code.toUpperCase()) || {};
    const prev = merged.get(key) || {};
    merged.set(key, {
      course_code: code,
      title: entry.title || prev.title || meta.title || code,
      credit_hours: Number(entry.credit_hours || prev.credit_hours || meta.credit_hours || 3),
      lecture_hours: Number(entry.lecture_hours || prev.lecture_hours || meta.lecture_hours || 3),
      lab_hours: Number(entry.lab_hours ?? prev.lab_hours ?? meta.lab_hours ?? 0),
      department: entry.department || prev.department || meta.department || 'Computer Science',
      semester_number: sem,
      section: entry.section || prev.section || 'A',
      teacher_name: entry.teacher_name || prev.teacher_name || 'Department Faculty',
      grade: entry.grade || prev.grade || null,
      grade_point: entry.grade_point !== undefined ? entry.grade_point : prev.grade_point,
      marks_obtained: entry.marks_obtained !== undefined ? entry.marks_obtained : prev.marks_obtained,
      total_marks: entry.total_marks !== undefined ? entry.total_marks : prev.total_marks,
      source_type: prev.source_type || entry.source_type || 'Academic Upload'
    });
  };

  // 1. Courses from Uploaded GPA / Results (exact courses forming student's SGPA/CGPA)
  for (const sem of (semesterList || [])) {
    for (const c of (sem.courses || [])) {
      upsertCourse(sem.semester_number, c.courseCode, {
        title: c.title,
        credit_hours: c.creditHours,
        grade: c.grade,
        grade_point: c.gradePoint,
        marks_obtained: c.marksObtained,
        total_marks: c.totalMarks,
        source_type: 'GPA Result'
      });
    }
  }

  // 2. Courses from Uploaded Exam Hall Slips (current examination semester load)
  if (Array.isArray(admitSlips) && admitSlips.length > 0) {
    for (const slip of admitSlips) {
      try {
        const parsed = typeof slip.schedule_json === 'string'
          ? JSON.parse(slip.schedule_json || '[]')
          : (slip.schedule_json || []);
        for (const p of (Array.isArray(parsed) ? parsed : [])) {
          upsertCourse(slip.semester_number || effectiveSemester, p.course_code || p.code, {
            title: p.course_title || p.title,
            source_type: 'Exam Hall Slip'
          });
        }
      } catch (e) { }
    }
  }

  // 3. Explicit enrollments rows if any exist
  try {
    const [rawEnrollments] = await db.query(`
      SELECT e.*, c.title, c.credit_hours, c.lecture_hours, c.lab_hours, c.department
      FROM enrollments e
      JOIN courses c ON e.course_code = c.code
      WHERE e.student_id = ?
      ORDER BY e.semester_number DESC
    `, [student.id]);
    const anyEnrollments = filterRowsByStudentBatch(rawEnrollments || [], student.batch);
    for (const en of (anyEnrollments || [])) {
      upsertCourse(en.semester_number, en.course_code, {
        title: en.title,
        credit_hours: en.credit_hours,
        lecture_hours: en.lecture_hours,
        lab_hours: en.lab_hours,
        department: en.department,
        teacher_name: en.teacher_name,
        section: en.section,
        source_type: 'Enrolled'
      });
    }
  } catch (e) { }

  // 4. Fallback: Timetable courses if nothing else exists yet (strictly matching student's program, semester, and batch)
  if (merged.size === 0) {
    try {
      const [ttRows] = await db.query(`
        SELECT DISTINCT t.course_code, COALESCE(c.title, t.course_title) as title,
               COALESCE(c.credit_hours, 3) as credit_hours, COALESCE(c.lecture_hours, 3) as lecture_hours,
               COALESCE(c.lab_hours, 0) as lab_hours, COALESCE(c.department, 'Computer Science') as department,
               t.teacher_name, t.section, t.semester_number, t.batch
        FROM timetable t
        LEFT JOIN courses c ON t.course_code = c.code
        WHERE t.program_code = ? AND t.semester_number = ?
        ORDER BY t.semester_number DESC
      `, [student.program_code, effectiveSemester]);
      const batchFilteredTt = filterTimetableRowsByStudentBatch(ttRows || [], student.batch);
      for (const t of batchFilteredTt) {
        upsertCourse(t.semester_number, t.course_code, {
          title: t.title,
          credit_hours: t.credit_hours,
          lecture_hours: t.lecture_hours,
          lab_hours: t.lab_hours,
          department: t.department,
          teacher_name: t.teacher_name,
          section: t.section,
          source_type: 'Timetable'
        });
      }
    } catch (e) { }
  }

  const registeredCourses = Array.from(merged.values()).sort((a, b) => {
    if (b.semester_number !== a.semester_number) return b.semester_number - a.semester_number;
    return String(a.course_code).localeCompare(String(b.course_code));
  });

  const distinctSemesters = Array.from(new Set(registeredCourses.map(c => c.semester_number))).sort((a, b) => b - a);
  return { effectiveSemester, registeredCourses, distinctSemesters };
}

/**
 * Get Student Academic History with pre-computed semester & cumulative GPA
 */
async function getStudentAcademicHistory(studentId, studentBatch = null) {
  // Query all results ordered by semester and strictly filter to the student's cohort batch
  const [rawResults] = await db.query(`
    SELECT r.*, c.title as course_title, c.credit_hours, c.lecture_hours, c.lab_hours, c.department
    FROM results r
    JOIN courses c ON r.course_code = c.code
    WHERE r.student_id = ?
    ORDER BY r.semester_number ASC, r.course_code ASC
  `, [studentId]);
  const results = studentBatch ? filterRowsByStudentBatch(rawResults || [], studentBatch) : (rawResults || []);

  // Group by semester
  const semesterMap = new Map();
  for (const r of results) {
    const semNum = r.semester_number;
    if (!semesterMap.has(semNum)) {
      semesterMap.set(semNum, []);
    }
    semesterMap.get(semNum).push({
      courseCode: r.course_code,
      title: r.course_title,
      creditHours: r.credit_hours,
      grade: r.grade,
      gradePoint: Number(r.grade_point),
      marksObtained: Number(r.total_obtained),
      totalMarks: Number(r.total_max),
      assignmentMarks: Number(r.assignment_marks),
      quizMarks: Number(r.quiz_marks),
      midMarks: Number(r.mid_marks),
      finalMarks: Number(r.final_marks),
      percentage: Number(r.percentage),
      isPassed: Boolean(r.is_passed)
    });
  }

  // Fetch official semester GPAs uploaded from files (semesters table stores sgpa, earned_ch, total_ch)
  const [rawSemesterRows] = await db.query(
    'SELECT semester_number, sgpa, earned_ch, total_ch, batch FROM semesters WHERE student_id = ?',
    [studentId]
  );
  const semesterRows = studentBatch ? filterRowsByStudentBatch(rawSemesterRows || [], studentBatch) : (rawSemesterRows || []);
  const semMetaMap = new Map();
  for (const sr of semesterRows) {
    const sNum = Number(sr.semester_number);
    semMetaMap.set(sNum, sr);
    if (!semesterMap.has(sNum)) {
      semesterMap.set(sNum, []);
    }
  }

  // Calculate SGPA and running CGPA for each semester
  const semesterList = [];
  let cumEarnedCH = 0;
  let cumWeightedPoints = 0;

  // Sort semesters in ascending order
  const sortedSemNums = Array.from(semesterMap.keys()).sort((a, b) => a - b);

  for (const semNum of sortedSemNums) {
    const courses = semesterMap.get(semNum) || [];
    const semGPA = calculateSemesterGPA(courses);
    const meta = semMetaMap.get(semNum);

    // Official file SGPA takes absolute precedence if present
    const effectiveSGPA = (meta && meta.sgpa !== null && !isNaN(Number(meta.sgpa)) && Number(meta.sgpa) > 0)
      ? Number(Number(meta.sgpa).toFixed(2))
      : semGPA.sgpa;

    const semCH = (meta && meta.earned_ch && Number(meta.earned_ch) > 0)
      ? Number(meta.earned_ch)
      : (semGPA.totalCH || (courses.length > 0 ? 18 : 0));

    cumEarnedCH += semCH;
    cumWeightedPoints += (effectiveSGPA * semCH);
    const runningCGPA = cumEarnedCH > 0 ? Number((cumWeightedPoints / cumEarnedCH).toFixed(2)) : effectiveSGPA;

    semesterList.push({
      semester_number: semNum,
      courses,
      total_ch: (meta && meta.total_ch) ? Number(meta.total_ch) : semGPA.totalCH,
      earned_ch: semCH,
      sgpa: effectiveSGPA,
      cgpa: runningCGPA,
      percentage: semGPA.percentage,
      total_obtained: semGPA.totalObtained,
      total_max: semGPA.totalMaxMarks
    });
  }

  const overallStats = {
    totalCH: cumEarnedCH,
    earnedCH: cumEarnedCH,
    cgpa: semesterList.length > 0 ? semesterList[semesterList.length - 1].cgpa : 0.00
  };

  return {
    semesterList,
    overallStats
  };
}

/**
 * Dashboard Tiles Data
 */
async function getDashboardData(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const studentId = student.id;

    // 1. Academic History
    const { semesterList, overallStats } = await getStudentAcademicHistory(studentId, student.batch);
    const completedSemesters = semesterList.filter(s => s.semester_number < student.current_semester);
    const latestSem = completedSemesters[completedSemesters.length - 1] || semesterList[semesterList.length - 1] || { sgpa: 0 };

    // 2. Attendance Summary (strictly isolated to student's id & batch)
    const [rawAttRows] = await db.query(`
      SELECT status, course_code, lecture_date, batch
      FROM attendance
      WHERE student_id = ?
    `, [studentId]);
    const attRows = filterRowsByStudentBatch(rawAttRows || [], student.batch);

    const overallAtt = calculateAttendanceMetrics(attRows);

    // Group attendance per course in current semester
    const courseAttMap = new Map();
    for (const r of attRows) {
      if (!courseAttMap.has(r.course_code)) courseAttMap.set(r.course_code, []);
      courseAttMap.get(r.course_code).push(r);
    }

    let atRiskCount = 0;
    for (const [code, records] of courseAttMap.entries()) {
      const stats = calculateAttendanceMetrics(records);
      if (stats.isAtRisk) atRiskCount++;
    }

    // 3. Admit Card / Exam Hall Slip Status + Effective Semester & Active Courses
    const admitSlips = await findBestExamHallSlips(student);
    const { effectiveSemester, registeredCourses, distinctSemesters } = await resolveEffectiveSemesterAndCourses(student, semesterList, admitSlips);

    // 4. Timetable for Today & Total Program Timetable Check (strictly isolated by program, semester, and batch)
    const currentDay = new Date().toLocaleDateString('en-US', { weekday: 'long', timeZone: 'Asia/Karachi' });

    const [rawProgramTimetable] = await db.query(`
      SELECT * FROM timetable
      WHERE program_code = ? AND semester_number = ?
      ORDER BY start_time ASC
    `, [student.program_code, effectiveSemester]);
    const allProgramTimetable = filterTimetableRowsByStudentBatch(rawProgramTimetable || [], student.batch);
    const fmtTime12 = (t) => {
      const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
      if (!m) return String(t || '').slice(0, 5);
      let h = parseInt(m[1], 10);
      const ap = h >= 12 ? 'PM' : 'AM';
      if (h === 0) h = 12;
      else if (h > 12) h -= 12;
      return `${String(h).padStart(2, '0')}:${m[2]} ${ap}`;
    };
    const todayClasses = (allProgramTimetable || []).filter(t => t.day_of_week === currentDay);
    const hasUploadedTimetable = (allProgramTimetable || []).length > 0;

    const [examSchedRows] = await db.query(`
      SELECT * FROM exam_schedule
      WHERE program_code = ? AND semester_number = ?
    `, [student.program_code, effectiveSemester]);
    const batchExamSched = filterRowsByStudentBatch(examSchedRows || [], student.batch);
    const hasExamSlip = admitSlips.length > 0 || batchExamSched.length > 0;

    // 6. Degree Audit calculations
    const totalRequiredCH = student.total_ch_required || 130;
    const earnedCH = overallStats.earnedCH || 0;
    const remainingCH = Math.max(0, totalRequiredCH - earnedCH);
    const degreeProgressPct = Math.round((earnedCH / totalRequiredCH) * 100);
    const hasResults = semesterList.length > 0;
    const hasAttendance = overallAtt.total > 0;

    return res.json({
      success: true,
      student: {
        ...student,
        current_semester: effectiveSemester,
        current_class: `${student.program_code} - Semester ${effectiveSemester}`,
        cgpa: overallStats.cgpa,
        earned_ch: earnedCH,
        overall_percentage: overallStats.overallPercentage
      },
      tiles: {
        results: {
          myResults: {
            title: 'My Results',
            countText: hasResults ? `${semesterList.length} Semesters` : 'No Results Yet',
            subText: hasResults
              ? `Latest SGPA: ${latestSem.sgpa.toFixed(2)} | CGPA: ${overallStats.cgpa.toFixed(2)}`
              : 'No results uploaded by Admin yet',
            icon: 'award'
          },
          degreeAudit: {
            title: 'Degree Audit',
            countText: `${earnedCH} / ${totalRequiredCH} CH`,
            subText: `${degreeProgressPct}% Degree Completed (${remainingCH} CH Left)`,
            icon: 'check-circle'
          }
        },
        academics: {
          registeredCourses: {
            title: 'Registered Courses',
            countText: registeredCourses.length > 0 ? `${registeredCourses.length} Courses` : 'Not Uploaded',
            subText: registeredCourses.length > 0
              ? `Across ${distinctSemesters.length || 1} Semester(s) (GPA & Current Load)`
              : 'No course registrations or results uploaded yet',
            icon: 'book-open'
          },
          timetable: {
            title: 'My Timetable',
            countText: hasUploadedTimetable ? `${todayClasses.length} Classes Today` : 'Not Uploaded',
            subText: hasUploadedTimetable
              ? (todayClasses.length > 0 ? `Next: ${todayClasses[0].course_code} at ${fmtTime12(todayClasses[0].start_time)}` : `${allProgramTimetable.length} weekly slots scheduled`)
              : 'Timetable not uploaded by Admin yet',
            icon: 'calendar'
          },
          personalDetails: {
            title: 'My Personal Details',
            countText: student.status || 'Active Student',
            subText: `${student.program_code} | Batch ${student.batch}`,
            icon: 'user'
          }
        },
        administration: {
          attendance: {
            title: 'Attendance Report',
            countText: hasAttendance ? `${overallAtt.percentage}% Overall` : 'Not Uploaded',
            subText: hasAttendance
              ? (atRiskCount > 0 ? `Warning: ${atRiskCount} Course(s) Below 75%` : 'All Courses Above 75% Threshold')
              : 'Attendance not uploaded by Admin yet',
            isWarning: hasAttendance && (atRiskCount > 0 || overallAtt.isAtRisk),
            icon: 'clock'
          },
          transcript: {
            title: 'Interim Transcript',
            countText: hasResults ? 'Verified Record' : 'No Results Yet',
            subText: hasResults ? 'Official Printable Transcript PDF' : 'Transcript updates once results are uploaded',
            icon: 'file-text'
          },
          admitCard: {
            title: 'Admit Card',
            countText: hasExamSlip ? 'Exam Hall Pass' : 'Not Issued Yet',
            subText: hasExamSlip
              ? (admitSlips.length > 0 ? `Semester ${admitSlips[0].semester_number} Official Slip` : `${examSchedCountRow.c} Scheduled Exam(s)`)
              : 'No exam hall slip uploaded by Admin yet',
            icon: 'credit-card'
          }
        },
        ai: {
          assistant: {
            title: 'AI Study Assistant',
            countText: 'Online 24/7',
            subText: 'Ask about grades, attendance & study advice',
            icon: 'message-square'
          },
          insights: {
            title: 'AI Performance Insights',
            countText: overallStats.cgpa >= 3.65 ? "Dean's List" : (overallStats.cgpa < 2.0 ? 'At Risk' : 'Good Standing'),
            subText: 'Personalized GPA trends & study suggestions',
            icon: 'trending-up'
          },
          simulator: {
            title: 'What-If Simulator',
            countText: 'CGPA Predictor',
            subText: 'Simulate grades for upcoming final exams',
            icon: 'sliders'
          }
        }
      }
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching dashboard data:', err);
    return res.status(500).json({ success: false, error: 'Failed to load student dashboard.' });
  }
}

/**
 * 1. My Results Module
 */
async function getMyResults(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const studentId = student.id;
    const { semesterList, overallStats } = await getStudentAcademicHistory(studentId, student.batch);

    // Extract batch year
    const match = String(student.batch || '').match(/\b(20\d\d)\b/);
    const startYear = match ? parseInt(match[1], 10) : 2024;

    // Attach academic year and session term to each semester
    const enrichedSemesters = semesterList.map(s => {
      const sem = parseInt(s.semester_number, 10) || 1;
      let yr = startYear;
      let term = 'Fall';
      if (sem === 1) { yr = startYear; term = 'Fall'; }
      else if (sem === 2) { yr = startYear + 1; term = 'Spring'; }
      else if (sem === 3) { yr = startYear + 1; term = 'Fall'; }
      else if (sem === 4) { yr = startYear + 2; term = 'Spring'; }
      else if (sem === 5) { yr = startYear + 2; term = 'Fall'; }
      else if (sem === 6) { yr = startYear + 3; term = 'Spring'; }
      else if (sem === 7) { yr = startYear + 3; term = 'Fall'; }
      else if (sem === 8) { yr = startYear + 4; term = 'Spring'; }
      else {
        yr = startYear + Math.floor((sem - 1) / 2);
        term = sem % 2 === 1 ? 'Fall' : 'Spring';
      }
      return { ...s, academic_year: yr, term };
    });

    // Chart.js data for Semester SGPA bar chart
    const chartLabels = enrichedSemesters.map(s => `Sem ${s.semester_number} (${s.term} ${s.academic_year})`);
    const chartData = enrichedSemesters.map(s => s.sgpa);

    return res.json({
      success: true,
      student: {
        id: student.id,
        name: student.name,
        registration_no: student.registration_no,
        batch: student.batch,
        batchYear: startYear,
        current_semester: student.current_semester
      },
      semesters: enrichedSemesters,
      overallStats,
      chart: {
        labels: chartLabels,
        data: chartData
      }
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching results:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve academic results.' });
  }
}

/**
 * 2. Attendance Report Module
 */
async function getAttendanceReport(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const studentId = student.id;

    // Fetch all attendance records strictly for this student & batch with course details
    const [rawRecords] = await db.query(`
      SELECT a.*, c.title as course_title, c.credit_hours, c.lab_hours
      FROM attendance a
      JOIN courses c ON a.course_code = c.code
      WHERE a.student_id = ?
      ORDER BY a.lecture_date DESC
    `, [studentId]);
    const records = filterRowsByStudentBatch(rawRecords || [], student.batch);

    // Group by course
    const courseMap = new Map();
    // Group by month
    const monthMap = new Map();

    for (const r of records) {
      // Course grouping
      if (!courseMap.has(r.course_code)) {
        courseMap.set(r.course_code, {
          course_code: r.course_code,
          course_title: r.course_title,
          credit_hours: r.credit_hours,
          lab_hours: r.lab_hours || 0,
          records: []
        });
      }
      courseMap.get(r.course_code).records.push(r);

      // Month grouping (YYYY-MM)
      const dateStr = new Date(r.lecture_date).toISOString().split('T')[0];
      const monthKey = dateStr.slice(0, 7); // e.g. "2026-03"
      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, []);
      }
      monthMap.get(monthKey).push({ ...r, dateStr });
    }

    // Process per-course statistics
    const courseBreakdown = [];
    let totalPresent = 0;
    let totalConducted = 0;

    const semNum = parseInt(student.current_semester, 10);
    const ordinalSem = semNum > 0
      ? `${semNum}${semNum % 100 >= 11 && semNum % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[semNum % 10] || 'th')}`
      : '';
    const progCode = String(student.program_code || 'BSCS').trim();
    const secLabel = student.section
      ? `Section ${student.section}`
      : (student.batch ? `Batch ${student.batch}` : '');
    const defaultClassType = [ordinalSem, progCode, secLabel].filter(Boolean).join(' ');

    for (const [code, item] of courseMap.entries()) {
      const metrics = calculateAttendanceMetrics(item.records);
      const absenceStats = calculateAbsencesAllowed(metrics.present, metrics.total, 32);
      const isLab = Number(item.lab_hours) > 0 || /L$/i.test(String(item.course_code || '')) || /\blab\b/i.test(String(item.course_title || ''));
      const netPct = metrics.total > 0
        ? Math.round(((metrics.present + (metrics.leave || 0)) / metrics.total) * 10000) / 100
        : metrics.percentage;

      totalPresent += metrics.present;
      totalConducted += metrics.total;

      courseBreakdown.push({
        course_code: item.course_code,
        course_title: item.course_title,
        credit_hours: item.credit_hours,
        lab_hours: item.lab_hours || 0,
        class_type: defaultClassType || 'BSCS',
        category: isLab ? 'LAB' : 'LECT',
        total: metrics.total,
        present: metrics.present,
        absent: metrics.absent,
        leave: metrics.leave,
        percentage: metrics.percentage,
        net_percentage: netPct,
        isAtRisk: metrics.isAtRisk,
        absencesAllowedNow: absenceStats.consecutiveAllowedNow,
        semesterAbsencesAllowed: absenceStats.totalRemainingInSemester
      });
    }

    // Monthly Chart Data
    const sortedMonths = Array.from(monthMap.keys()).sort();
    const monthLabels = [];
    const monthPercentages = [];

    for (const m of sortedMonths) {
      const monthRecs = monthMap.get(m);
      const mMetrics = calculateAttendanceMetrics(monthRecs);
      // Format label as "Mar 2026"
      const [year, month] = m.split('-');
      const d = new Date(year, parseInt(month, 10) - 1, 1);
      const monthName = d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
      monthLabels.push(monthName);
      monthPercentages.push(mMetrics.percentage);
    }

    const overallPct = totalConducted > 0 ? Math.round((totalPresent / totalConducted) * 10000) / 100 : 100;

    return res.json({
      success: true,
      overall: {
        total: totalConducted,
        present: totalPresent,
        absent: totalConducted - totalPresent,
        percentage: overallPct,
        isAtRisk: overallPct < (universityConfig.minimumAttendance || 75),
        minimumAttendanceRequired: universityConfig.minimumAttendance || 75
      },
      courses: courseBreakdown,
      monthlyChart: {
        labels: monthLabels,
        data: monthPercentages
      },
      calendarRecords: records.map(r => ({
        id: r.id,
        course_code: r.course_code,
        course_title: r.course_title,
        date: new Date(r.lecture_date).toISOString().split('T')[0],
        status: r.status,
        remarks: r.remarks
      }))
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching attendance:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve attendance report.' });
  }
}

/**
 * 3. Interim Transcript Module
 */
async function getInterimTranscript(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const { semesterList, overallStats } = await getStudentAcademicHistory(student.id, student.batch);

    return res.json({
      success: true,
      university: {
        name: universityConfig.name,
        shortName: universityConfig.shortName,
        city: universityConfig.city,
        address: universityConfig.address,
        phone: universityConfig.phone,
        email: universityConfig.email,
        website: universityConfig.website
      },
      student,
      semesters: semesterList,
      overallStats,
      gradingScale: universityConfig.gradingScale
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching transcript:', err);
    return res.status(500).json({ success: false, error: 'Failed to generate transcript data.' });
  }
}

/**
 * Download Transcript as PDF
 */
async function downloadTranscriptPDF(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).send('Unauthorized');
    }
    const { semesterList, overallStats } = await getStudentAcademicHistory(student.id, student.batch);

    const pdfBuffer = await pdfService.generateInterimTranscriptPDF(student, semesterList, overallStats);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Interim_Transcript_${student.registration_no}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    console.error('[Student Portal] PDF transcript error:', err);
    return res.status(500).send('Error generating transcript PDF.');
  }
}

/**
 * 4. Registered Courses Module
 */
async function getRegisteredCourses(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const [{ semesterList }, admitSlips] = await Promise.all([
      getStudentAcademicHistory(student.id, student.batch),
      findBestExamHallSlips(student)
    ]);
    const { effectiveSemester, registeredCourses, distinctSemesters } = await resolveEffectiveSemesterAndCourses(student, semesterList, admitSlips);

    return res.json({
      success: true,
      currentSemester: effectiveSemester,
      semesters: distinctSemesters,
      courses: registeredCourses
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching registered courses:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve registered courses.' });
  }
}

/**
 * 5. My Timetable Module
 */
async function getMyTimetable(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }

    const [{ semesterList }, admitSlips] = await Promise.all([
      getStudentAcademicHistory(student.id, student.batch),
      findBestExamHallSlips(student)
    ]);
    const { effectiveSemester } = await resolveEffectiveSemesterAndCourses(student, semesterList, admitSlips);

    const [rawTimetable] = await db.query(`
      SELECT * FROM timetable
      WHERE program_code = ? AND semester_number = ?
      ORDER BY 
        CASE day_of_week
          WHEN 'Monday' THEN 1
          WHEN 'Tuesday' THEN 2
          WHEN 'Wednesday' THEN 3
          WHEN 'Thursday' THEN 4
          WHEN 'Friday' THEN 5
          WHEN 'Saturday' THEN 6
          ELSE 7
        END, start_time ASC
    `, [student.program_code, effectiveSemester]);

    const timetable = filterTimetableRowsByStudentBatch(rawTimetable || [], student.batch);
    const currentDay = new Date().toLocaleDateString('en-US', { weekday: 'long', timeZone: 'Asia/Karachi' });
    const studentBatchKey = extractBatchKey(student.batch) || String(student.batch || '').trim();

    const todayEvents = timetable.filter(t => t.day_of_week === currentDay);

    return res.json({
      success: true,
      currentDay,
      semesterNumber: timetable[0]?.semester_number || effectiveSemester,
      programCode: timetable[0]?.program_code || student.program_code,
      batch: timetable[0]?.batch || studentBatchKey,
      todayEventsCount: todayEvents.length,
      todayEvents,
      weeklySchedule: timetable
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching timetable:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve timetable.' });
  }
}

/**
 * 6. Degree Audit Module
 */
async function getDegreeAudit(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const { semesterList, overallStats } = await getStudentAcademicHistory(student.id, student.batch);

    const totalRequiredCH = student.total_ch_required || 130;
    const earnedCH = overallStats.earnedCH || 0;
    const remainingCH = Math.max(0, totalRequiredCH - earnedCH);
    const progressPct = Math.round((earnedCH / totalRequiredCH) * 100);

    // List completed courses
    const completedCourses = [];
    for (const sem of semesterList) {
      for (const c of sem.courses) {
        if (c.isPassed) {
          completedCourses.push({
            code: c.courseCode,
            title: c.title,
            creditHours: c.creditHours,
            grade: c.grade,
            semester: sem.semester_number
          });
        }
      }
    }

    // Pending courses from university catalog scoped cleanly to this student's batch
    const [allProgramCourses] = await db.query('SELECT * FROM courses ORDER BY code ASC');
    const studentBatchKey = extractBatchKey(student.batch);
    const myBatchCodes = new Set();
    const otherBatchCodes = new Set();

    try {
      const [batchCourseUsage] = await db.query(`
        SELECT DISTINCT r.course_code, s.batch
        FROM results r
        JOIN students s ON r.student_id = s.id
        UNION
        SELECT DISTINCT t.course_code, t.batch
        FROM timetable t
        WHERE t.batch IS NOT NULL
      `);
      for (const row of (batchCourseUsage || [])) {
        const cCode = String(row.course_code || '').toUpperCase().trim();
        const rBatch = extractBatchKey(row.batch);
        if (!cCode || !rBatch) continue;
        if (!studentBatchKey || rBatch === studentBatchKey) {
          myBatchCodes.add(cCode);
        } else {
          otherBatchCodes.add(cCode);
        }
      }
      const admitSlips = await findBestExamHallSlips(student);
      for (const slip of admitSlips) {
        const sched = typeof slip.schedule_json === 'string' ? JSON.parse(slip.schedule_json || '[]') : (slip.schedule_json || []);
        for (const item of (Array.isArray(sched) ? sched : [])) {
          const cCode = String(item.course_code || item.code || '').toUpperCase().trim();
          if (cCode) myBatchCodes.add(cCode);
        }
      }
      const [allSlipUsage] = await db.query('SELECT batch, schedule_json FROM exam_hall_slips WHERE batch IS NOT NULL');
      for (const sl of (allSlipUsage || [])) {
        const sBatch = extractBatchKey(sl.batch);
        if (!sBatch) continue;
        const sched = typeof sl.schedule_json === 'string' ? JSON.parse(sl.schedule_json || '[]') : (sl.schedule_json || []);
        for (const item of (Array.isArray(sched) ? sched : [])) {
          const cCode = String(item.course_code || item.code || '').toUpperCase().trim();
          if (!cCode) continue;
          if (!studentBatchKey || sBatch === studentBatchKey) myBatchCodes.add(cCode);
          else otherBatchCodes.add(cCode);
        }
      }
    } catch (e) { }

    const completedCodes = new Set(completedCourses.map(c => (c.code || '').toUpperCase()));
    const pendingCourses = (allProgramCourses || []).filter(c => {
      const cUpper = String(c.code || '').toUpperCase().trim();
      if (!cUpper || cUpper === 'OVERALL') return false;
      if (completedCodes.has(cUpper)) return false;
      if (otherBatchCodes.has(cUpper) && !myBatchCodes.has(cUpper)) return false;
      return true;
    });

    return res.json({
      success: true,
      audit: {
        totalRequiredCH,
        earnedCH,
        remainingCH,
        progressPct,
        currentCGPA: overallStats.cgpa,
        minimumGraduationCGPA: 2.00,
        completedCourses,
        pendingCourses
      }
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching degree audit:', err);
    return res.status(500).json({ success: false, error: 'Failed to calculate degree audit: ' + (err.message || 'Server error') });
  }
}

/**
 * 7. Personal Details Module
 */
async function getPersonalDetails(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }
    const studentId = student.id;
    const [rows] = await db.query(`
      SELECT s.*, p.name as program_name, p.faculty, p.department
      FROM students s
      LEFT JOIN programs p ON s.program_code = p.code
      WHERE s.id = ?
    `, [studentId]);

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Student record not found.' });
    }

    const s = rows[0];
    const [{ semesterList }, admitSlips] = await Promise.all([
      getStudentAcademicHistory(studentId, s.batch),
      findBestExamHallSlips(s)
    ]);
    const { effectiveSemester } = await resolveEffectiveSemesterAndCourses(s, semesterList, admitSlips);

    return res.json({
      success: true,
      profile: {
        registration_no: s.registration_no,
        name: s.name,
        father_name: s.father_name,
        email: s.email,
        phone: s.phone,
        father_phone: s.father_phone,
        program_code: s.program_code,
        program_name: s.program_name,
        faculty: s.faculty,
        department: s.department,
        batch: s.batch,
        current_semester: effectiveSemester,
        status: s.status,
        dob: s.dob ? new Date(s.dob).toISOString().split('T')[0] : 'N/A',
        address: s.address || 'N/A'
      }
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching profile:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve student profile.' });
  }
}

/**
 * 8. Admit Card Module (Prefers Official Uploaded Exam Hall Slip if Present)
 */
async function getAdmitCard(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }

    const slips = await findBestExamHallSlips(student);

    if (slips.length > 0) {
      const slip = slips[0];
      let parsedSchedule = [];
      try {
        parsedSchedule = typeof slip.schedule_json === 'string' ? JSON.parse(slip.schedule_json) : (slip.schedule_json || []);
      } catch (e) { }

      const venue = slip.exam_venue || 'Sheikhupura Campus - Examination Hall';
      return res.json({
        success: true,
        issued: parsedSchedule.length > 0,
        student: {
          ...student,
          name: slip.student_name || student.name,
          father_name: slip.father_name || student.father_name,
          roll_number: slip.roll_number || student.registration_no,
          current_semester: slip.semester_number || student.current_semester
        },
        examSchedule: parsedSchedule.map(p => ({
          course_code: p.course_code || p.code || '',
          course_title: p.course_title || p.title || '',
          exam_date: p.date || p.exam_date || 'TBA',
          day_of_week: p.day || p.day_of_week || '',
          start_time: p.time || p.start_time || 'TBA',
          end_time: p.end_time || '',
          room: p.room || venue,
          invigilator: p.invigilator || 'Assigned'
        })),
        examCenter: venue
      });
    }

    const [{ semesterList }, admitSlips] = await Promise.all([
      getStudentAcademicHistory(student.id, student.batch),
      findBestExamHallSlips(student)
    ]);
    const { effectiveSemester } = await resolveEffectiveSemesterAndCourses(student, semesterList, admitSlips);

    const [rawSchedule] = await db.query(`
      SELECT es.*, c.title as course_title, c.credit_hours
      FROM exam_schedule es
      JOIN courses c ON es.course_code = c.code
      WHERE es.program_code = ? AND es.semester_number = ?
      ORDER BY es.exam_date ASC, es.start_time ASC
    `, [student.program_code, effectiveSemester]);
    const schedule = filterRowsByStudentBatch(rawSchedule || [], student.batch);

    return res.json({
      success: true,
      issued: schedule.length > 0,
      student,
      examSchedule: schedule,
      examCenter: schedule.length > 0 ? 'Main Academic Block, Sheikhupura Campus' : null
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching admit card:', err);
    return res.status(500).json({ success: false, error: 'Failed to load admit card details.' });
  }
}

/**
 * Download Admit Card as PDF
 */
async function downloadAdmitCardPDF(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).send('Unauthorized');
    }

    const slips = await findBestExamHallSlips(student);

    let schedule = [];
    let enrichedStudent = { ...student };
    if (slips.length > 0) {
      const slip = slips[0];
      const venue = slip.exam_venue || 'Sheikhupura Campus - Examination Hall';
      enrichedStudent = {
        ...student,
        name: slip.student_name || student.name,
        father_name: slip.father_name || student.father_name,
        roll_number: slip.roll_number || student.registration_no,
        current_semester: slip.semester_number || student.current_semester,
        examCenter: venue
      };
      try {
        const parsed = typeof slip.schedule_json === 'string' ? JSON.parse(slip.schedule_json) : (slip.schedule_json || []);
        schedule = parsed.map(p => ({
          course_code: p.course_code || p.code || '',
          course_title: p.course_title || p.title || '',
          exam_date: p.date || p.exam_date || 'TBA',
          day_of_week: p.day || p.day_of_week || '',
          start_time: p.time || p.start_time || 'TBA',
          end_time: p.end_time || '',
          room: p.room || venue
        }));
      } catch (e) { }
    }

    if (schedule.length === 0) {
      const { semesterList } = await getStudentAcademicHistory(student.id, student.batch);
      const { effectiveSemester } = await resolveEffectiveSemesterAndCourses(student, semesterList, slips);
      const [dbSched] = await db.query(`
        SELECT es.*, c.title as course_title, c.credit_hours
        FROM exam_schedule es
        JOIN courses c ON es.course_code = c.code
        WHERE es.program_code = ? AND es.semester_number = ?
        ORDER BY es.exam_date ASC, es.start_time ASC
      `, [student.program_code, effectiveSemester]);
      schedule = filterRowsByStudentBatch(dbSched || [], student.batch);
    }

    const pdfBuffer = await pdfService.generateAdmitCardPDF(enrichedStudent, [], schedule);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Admit_Card_${student.registration_no}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    console.error('[Student Portal] Error generating admit card PDF:', err);
    return res.status(500).send('Error generating admit card PDF.');
  }
}

/**
 * 9. Academic Calendar (Only reflects official calendar/dates uploaded from Admin Portal)
 */
async function getAcademicCalendar(req, res) {
  try {
    const student = await resolveStudent(req);
    if (!student) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Student session not found' });
    }

    const [rawCalUploads] = await db.query(`
      SELECT original_filename, instruction, batch, extracted_json
      FROM uploads
      WHERE status = 'confirmed'
        AND (LOWER(original_filename) LIKE '%calendar%'
          OR LOWER(COALESCE(instruction, '')) LIKE '%calendar%'
          OR LOWER(original_filename) LIKE '%date_sheet%'
          OR LOWER(original_filename) LIKE '%datesheet%'
          OR LOWER(COALESCE(instruction, '')) LIKE '%academic dates%')
      ORDER BY id DESC
      LIMIT 20
    `);

    const calWithBatch = (rawCalUploads || []).map(u => {
      let parsed = {};
      try { parsed = JSON.parse(u.extracted_json || '{}'); } catch (e) { }
      const uBatch = extractBatchKey(u.batch || parsed.batch)
        || extractBatchFromInstruction(u.instruction)
        || extractBatchFromText(u.original_filename, parsed.summary)
        || null;
      return { ...u, batch: uBatch, _parsed: parsed };
    });

    const calUploads = filterRowsByStudentBatch(calWithBatch, student.batch);
    if (calUploads.length > 0) {
      const top = calUploads[0];
      const parsed = top._parsed || {};
      const events = Array.isArray(parsed.records) ? parsed.records : [];
      return res.json({
        success: true,
        hasCalendar: events.length > 0 || Boolean(parsed.rawTextPreview),
        sourceTitle: top.instruction || top.original_filename,
        columns: parsed.columns || null,
        events,
        rawText: parsed.rawTextPreview || ''
      });
    }

    return res.json({
      success: true,
      hasCalendar: false,
      events: []
    });
  } catch (err) {
    console.error('[Student Portal] Error fetching academic calendar:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve academic calendar.' });
  }
}

module.exports = {
  getStudentAcademicHistory,
  getDashboardData,
  getMyResults,
  getAttendanceReport,
  getInterimTranscript,
  downloadTranscriptPDF,
  getRegisteredCourses,
  getMyTimetable,
  getDegreeAudit,
  getPersonalDetails,
  getAdmitCard,
  downloadAdmitCardPDF,
  getAcademicCalendar
};

