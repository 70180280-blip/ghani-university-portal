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
 * Get Student Academic History with pre-computed semester & cumulative GPA
 */
async function getStudentAcademicHistory(studentId) {
  // Query all results ordered by semester
  const [results] = await db.query(`
    SELECT r.*, c.title as course_title, c.credit_hours, c.lecture_hours, c.lab_hours, c.department
    FROM results r
    JOIN courses c ON r.course_code = c.code
    WHERE r.student_id = ?
    ORDER BY r.semester_number ASC, r.course_code ASC
  `, [studentId]);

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
  const [semesterRows] = await db.query(
    'SELECT semester_number, sgpa, earned_ch, total_ch FROM semesters WHERE student_id = ?',
    [studentId]
  );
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
    const { semesterList, overallStats } = await getStudentAcademicHistory(studentId);
    const completedSemesters = semesterList.filter(s => s.semester_number < student.current_semester);
    const latestSem = completedSemesters[completedSemesters.length - 1] || semesterList[semesterList.length - 1] || { sgpa: 0 };

    // 2. Attendance Summary
    const [attRows] = await db.query(`
      SELECT status, course_code, lecture_date
      FROM attendance
      WHERE student_id = ?
    `, [studentId]);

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

    // 3. Registered Courses
    let [registeredCourses] = await db.query(`
      SELECT e.*, c.title, c.credit_hours, c.lecture_hours, c.lab_hours
      FROM enrollments e
      JOIN courses c ON e.course_code = c.code
      WHERE e.student_id = ? AND e.semester_number = ?
    `, [studentId, student.current_semester]);

    if (!registeredCourses || registeredCourses.length === 0) {
      const [anyEnrollments] = await db.query(`
        SELECT e.*, c.title, c.credit_hours, c.lecture_hours, c.lab_hours
        FROM enrollments e
        JOIN courses c ON e.course_code = c.code
        WHERE e.student_id = ?
        ORDER BY e.semester_number DESC
      `, [studentId]);
      registeredCourses = anyEnrollments || [];
    }

    // 4. Timetable for Today & Total Program Timetable Check
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const currentDay = days[new Date().getDay()];

    const [todayClasses] = await db.query(`
      SELECT * FROM timetable
      WHERE program_code = ? AND semester_number = ? AND day_of_week = ?
      ORDER BY start_time ASC
    `, [student.program_code, student.current_semester, currentDay]);

    const [[timetableCountRow]] = await db.query(`
      SELECT COUNT(*) as c FROM timetable
      WHERE program_code = ? AND semester_number = ?
    `, [student.program_code, student.current_semester]);
    const hasUploadedTimetable = (timetableCountRow?.c || 0) > 0;

    // 5. Admit Card / Exam Hall Slip Status
    const [admitSlips] = await db.query(`
      SELECT semester_number FROM exam_hall_slips
      WHERE student_id = ? OR UPPER(TRIM(registration_no)) = ?
      ORDER BY semester_number DESC LIMIT 1
    `, [studentId, student.registration_no]);

    const [[examSchedCountRow]] = await db.query(`
      SELECT COUNT(*) as c FROM exam_schedule
      WHERE program_code = ? AND semester_number = ?
    `, [student.program_code, student.current_semester]);
    const hasExamSlip = admitSlips.length > 0 || (examSchedCountRow?.c || 0) > 0;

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
        current_class: `${student.program_code} - Semester ${student.current_semester}`,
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
              ? `Semester ${student.current_semester} Registered Load`
              : 'No course registrations uploaded by Admin yet',
            icon: 'book-open'
          },
          timetable: {
            title: 'My Timetable',
            countText: hasUploadedTimetable ? `${todayClasses.length} Classes Today` : 'Not Uploaded',
            subText: hasUploadedTimetable
              ? (todayClasses.length > 0 ? `Next: ${todayClasses[0].course_code} at ${todayClasses[0].start_time.slice(0, 5)}` : 'No classes scheduled today')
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
    const { semesterList, overallStats } = await getStudentAcademicHistory(studentId);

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

    // Fetch all attendance records with course details
    const [records] = await db.query(`
      SELECT a.*, c.title as course_title, c.credit_hours
      FROM attendance a
      JOIN courses c ON a.course_code = c.code
      WHERE a.student_id = ?
      ORDER BY a.lecture_date DESC
    `, [studentId]);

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

    for (const [code, item] of courseMap.entries()) {
      const metrics = calculateAttendanceMetrics(item.records);
      const absenceStats = calculateAbsencesAllowed(metrics.present, metrics.total, 32);

      totalPresent += metrics.present;
      totalConducted += metrics.total;

      courseBreakdown.push({
        course_code: item.course_code,
        course_title: item.course_title,
        credit_hours: item.credit_hours,
        total: metrics.total,
        present: metrics.present,
        absent: metrics.absent,
        leave: metrics.leave,
        percentage: metrics.percentage,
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
    const { semesterList, overallStats } = await getStudentAcademicHistory(student.id);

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
    const { semesterList, overallStats } = await getStudentAcademicHistory(student.id);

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
    let [courses] = await db.query(`
      SELECT e.*, c.title, c.credit_hours, c.lecture_hours, c.lab_hours, c.department, c.prerequisite
      FROM enrollments e
      JOIN courses c ON e.course_code = c.code
      WHERE e.student_id = ? AND e.semester_number = ?
    `, [student.id, student.current_semester]);

    if (!courses || courses.length === 0) {
      const [anyEnrollments] = await db.query(`
        SELECT e.*, c.title, c.credit_hours, c.lecture_hours, c.lab_hours, c.department, c.prerequisite
        FROM enrollments e
        JOIN courses c ON e.course_code = c.code
        WHERE e.student_id = ?
        ORDER BY e.semester_number DESC
      `, [student.id]);
      courses = anyEnrollments || [];
    }

    return res.json({
      success: true,
      currentSemester: student.current_semester,
      courses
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

    const [timetable] = await db.query(`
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
    `, [student.program_code, student.current_semester]);

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const currentDay = days[new Date().getDay()];

    const todayEvents = timetable.filter(t => t.day_of_week === currentDay);

    return res.json({
      success: true,
      currentDay,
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
    const { semesterList, overallStats } = await getStudentAcademicHistory(student.id);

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

    // Pending courses from university catalog for this program
    const [allProgramCourses] = await db.query('SELECT * FROM courses ORDER BY code ASC');
    const completedCodes = new Set(completedCourses.map(c => (c.code || '').toUpperCase()));
    const pendingCourses = (allProgramCourses || []).filter(c => !completedCodes.has((c.code || '').toUpperCase()));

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
        current_semester: s.current_semester,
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

    // Check if official exam hall slip exists in exam_hall_slips table
    const [slips] = await db.query(`
      SELECT * FROM exam_hall_slips
      WHERE student_id = ? OR UPPER(TRIM(registration_no)) = ? OR UPPER(TRIM(student_name)) = ?
      ORDER BY semester_number DESC LIMIT 1
    `, [student.id, student.registration_no, student.name.toUpperCase().trim()]);

    if (slips.length > 0) {
      const slip = slips[0];
      let parsedSchedule = [];
      try {
        parsedSchedule = typeof slip.schedule_json === 'string' ? JSON.parse(slip.schedule_json) : (slip.schedule_json || []);
      } catch (e) { }

      return res.json({
        success: true,
        issued: true,
        student: {
          ...student,
          name: slip.student_name || student.name,
          father_name: slip.father_name || student.father_name,
          roll_number: slip.roll_number || student.registration_no,
          current_semester: slip.semester_number || student.current_semester
        },
        examSchedule: parsedSchedule.map(p => ({
          course_code: p.course_code || p.code,
          course_title: p.course_title || p.title,
          exam_date: p.date,
          day_of_week: p.day,
          start_time: p.time,
          invigilator: p.invigilator || 'Assigned'
        })),
        examCenter: slip.exam_venue || 'Sheikhupura Campus - Examination Hall'
      });
    }

    const [schedule] = await db.query(`
      SELECT es.*, c.title as course_title, c.credit_hours
      FROM exam_schedule es
      JOIN courses c ON es.course_code = c.code
      WHERE es.program_code = ? AND es.semester_number = ?
      ORDER BY es.exam_date ASC, es.start_time ASC
    `, [student.program_code, student.current_semester]);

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

    const [slips] = await db.query(`
      SELECT * FROM exam_hall_slips
      WHERE student_id = ? OR UPPER(TRIM(registration_no)) = ? OR UPPER(TRIM(student_name)) = ?
      ORDER BY semester_number DESC LIMIT 1
    `, [student.id, student.registration_no, student.name.toUpperCase().trim()]);

    let schedule = [];
    if (slips.length > 0) {
      try {
        const parsed = typeof slips[0].schedule_json === 'string' ? JSON.parse(slips[0].schedule_json) : (slips[0].schedule_json || []);
        schedule = parsed.map(p => ({
          course_code: p.course_code || p.code,
          course_title: p.course_title || p.title,
          exam_date: p.date,
          day_of_week: p.day,
          start_time: p.time
        }));
      } catch (e) { }
    }

    if (schedule.length === 0) {
      const [dbSched] = await db.query(`
        SELECT es.*, c.title as course_title, c.credit_hours
        FROM exam_schedule es
        JOIN courses c ON es.course_code = c.code
        WHERE es.program_code = ? AND es.semester_number = ?
        ORDER BY es.exam_date ASC, es.start_time ASC
      `, [student.program_code, student.current_semester]);
      schedule = dbSched;
    }

    const pdfBuffer = await pdfService.generateAdmitCardPDF(student, [], schedule);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Admit_Card_${student.registration_no}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    console.error('[Student Portal] Error generating admit card PDF:', err);
    return res.status(500).send('Error generating admit card PDF.');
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
  downloadAdmitCardPDF
};

