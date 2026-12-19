/**
 * Admin Portal Controller
 * 
 * Implements:
 * - Dashboard stats & live counts
 * - AI File Ingestion (PDF, Excel, PPTX) with prompt injection defense
 * - Preview, validation, flag impossible values & confirmation
 * - Manual inline editing of students, marks, and attendance
 * - Delete upload & rollback
 * - Export students, results, attendance to Excel
 * - AI Admin Search (Safe parameterized queries)
 * - AI At-Risk Student Report
 * - Audit logging
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const db = require('../db/pool');
const { parseUploadedFile } = require('../services/fileParserService');
const aiService = require('../services/aiService');
const { logAdminAction } = require('../middleware/security');
const { extractBatchKey, extractBatchFromText, extractBatchFromInstruction } = require('../utils/batch');

async function archiveUploadToBlob(filePath, storedFilename, mimeType) {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !filePath || !fs.existsSync(filePath)) {
    return null;
  }
  try {
    const { put } = require('@vercel/blob');
    const fileBuffer = fs.readFileSync(filePath);
    const pathname = `gtiu-uploads/${storedFilename}`;
    try {
      const blob = await put(pathname, fileBuffer, { access: 'private', contentType: mimeType || undefined, addRandomSuffix: true });
      return blob.url;
    } catch (accessErr) {
      const blob = await put(pathname, fileBuffer, { access: 'public', contentType: mimeType || undefined, addRandomSuffix: true });
      return blob.url;
    }
  } catch (e) {
    console.warn('[Vercel Blob] Optional archival skipped:', e.message);
    return null;
  }
}
const {
  calculateSubjectPercentage,
  getGradeAndPoints,
  calculateAttendanceMetrics,
  calculateSemesterGPA,
  calculateCumulativeGPA,
  normalizeRegNo,
  normalizeName
} = require('../utils/calculations');

/**
 * 1. Admin Dashboard Stats
 */
async function getDashboardStats(req, res) {
  try {
    const [studentsCount] = await db.query('SELECT COUNT(*) as c FROM students');
    const [uploadsCount] = await db.query('SELECT COUNT(*) as c FROM uploads');
    const [coursesCount] = await db.query('SELECT COUNT(*) as c FROM courses');

    // Fast memory aggregation instead of 400+ remote DB roundtrips
    const [students] = await db.query('SELECT id FROM students');
    const [failedRows] = await db.query("SELECT DISTINCT student_id FROM results WHERE grade = 'F'");
    const failSet = new Set(failedRows.map(r => r.student_id));

    const [attRows] = await db.query("SELECT student_id, status FROM attendance");
    const attMap = new Map();
    for (const a of attRows) {
      if (!attMap.has(a.student_id)) attMap.set(a.student_id, { total: 0, present: 0 });
      const entry = attMap.get(a.student_id);
      entry.total++;
      if (a.status === 'present') entry.present++;
    }

    const [allResults] = await db.query("SELECT student_id, grade_point, total_obtained, total_max FROM results");
    const gpaMap = new Map();
    for (const r of allResults) {
      if (!gpaMap.has(r.student_id)) gpaMap.set(r.student_id, []);
      gpaMap.get(r.student_id).push({
        creditHours: 3,
        gradePoint: Number(r.grade_point),
        marksObtained: Number(r.total_obtained),
        totalMarks: Number(r.total_max)
      });
    }

    let atRiskCount = 0;
    for (const s of students) {
      if (failSet.has(s.id)) {
        atRiskCount++;
        continue;
      }
      const att = attMap.get(s.id);
      if (att && att.total > 0 && ((att.present / att.total) * 100) < 75) {
        atRiskCount++;
        continue;
      }
      const resCourses = gpaMap.get(s.id);
      if (resCourses && resCourses.length > 0) {
        const gpa = calculateSemesterGPA(resCourses);
        if (gpa.totalCH > 0 && gpa.sgpa < 2.0) {
          atRiskCount++;
        }
      }
    }

    // Recent Uploads
    const [recentUploads] = await db.query('SELECT * FROM uploads ORDER BY created_at DESC LIMIT 5');

    // Recent Audit Logs
    const [recentLogs] = await db.query('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 10');

    return res.json({
      success: true,
      counts: {
        students: studentsCount[0].c,
        uploads: uploadsCount[0].c,
        courses: coursesCount[0].c,
        atRiskStudents: atRiskCount
      },
      recentUploads,
      recentLogs
    });
  } catch (err) {
    console.error('[Admin Portal] Error loading stats:', err);
    return res.status(500).json({ success: false, error: 'Failed to load admin stats.' });
  }
}

/**
 * 2. Upload File and Generate AI Preview
 */
async function uploadFile(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded.' });
    }

    const { instruction } = req.body;
    const adminUser = req.session.admin?.username || 'admin';
    const filePath = req.file.path;
    const originalName = req.file.originalname;
    const mimeType = req.file.mimetype;

    // 1. Extract raw text from file
    const parsedFile = await parseUploadedFile(filePath, originalName, mimeType);

    // 2. Fetch active students and courses for mapping
    const [students] = await db.query('SELECT id, registration_no, name, father_name, batch FROM students');
    const [courses] = await db.query('SELECT code, title FROM courses');

    // 3. AI extraction & normalization (prioritizes high-precision smart spreadsheet parsing)
    const aiExtracted = await aiService.parseAdminUpload(parsedFile, instruction, students, courses);
    const targetBatch = extractBatchFromInstruction(instruction)
      || extractBatchKey(aiExtracted.batch)
      || extractBatchFromText(originalName, aiExtracted.summary, parsedFile.rawTextPreview ? parsedFile.rawTextPreview.slice(0, 1500) : '')
      || null;

    const detectedUploadType = String(aiExtracted.detected_type || 'marks').toLowerCase().trim();
    const needsStudentIdentity = ['students', 'student_list', 'marks', 'attendance', 'exam_slips', 'exam_hall_slips', 'admit_cards'].includes(detectedUploadType);

    // 4. Validate records, detect impossible values, and flag anomalies
    const validatedRecords = (aiExtracted.records || []).map(r => {
      const flags = [...(r.flags || [])];
      let needsReview = false;

      // Total marks checks
      if (r.total_obtained > (r.total_max || 100)) {
        flags.push(`Impossible value: Obtained marks (${r.total_obtained}) exceed max marks (${r.total_max || 100})`);
      }
      if (r.total_obtained < 0 || r.mid_marks < 0 || r.final_marks < 0) {
        flags.push('Impossible value: Negative marks detected');
      }

      // Attendance checks
      const attHeldVal = Number(r.attendance_held ?? r.total_classes_held);
      const attPresVal = Number(r.attendance_present ?? r.total_classes_attended);
      if (!isNaN(attHeldVal) && !isNaN(attPresVal) && attPresVal > attHeldVal) {
        flags.push(`Impossible value: Present classes (${attPresVal}) exceed total held (${attHeldVal})`);
      }

      let finalRegNo = normalizeRegNo(r.registration_no);
      let rollNumber = r.roll_number ? String(r.roll_number).trim() : '';
      let matchedStudent = null;
      const recBatch = extractBatchKey(r.batch) || targetBatch || null;

      if (needsStudentIdentity) {
        if (finalRegNo) {
          matchedStudent = students.find(s => normalizeRegNo(s.registration_no) === finalRegNo) || null;
          if (matchedStudent && targetBatch && extractBatchKey(matchedStudent.batch) && extractBatchKey(matchedStudent.batch) !== targetBatch) {
            needsReview = true;
            flags.push(`Batch Mismatch: ${finalRegNo} belongs to Batch ${matchedStudent.batch}, while upload targets Batch ${targetBatch}.`);
          }
        }

        // If registration_no was missing or was actually a class Roll Number (e.g. Exam Hall Slips), resolve via unique Name + Father Name within targetBatch
        if (!matchedStudent) {
          const normSName = normalizeName(r.student_name || r.name);
          const normFName = normalizeName(r.father_name);
          const nameMatches = students.filter(s => {
            if (normalizeName(s.name) !== normSName) return false;
            if (normFName && normalizeName(s.father_name) !== normFName) return false;
            if (recBatch && extractBatchKey(s.batch) && extractBatchKey(s.batch) !== recBatch) return false;
            return true;
          });

          if (nameMatches.length === 1 && (!finalRegNo || detectedUploadType === 'exam_slips' || detectedUploadType === 'exam_hall_slips' || detectedUploadType === 'admit_cards')) {
            matchedStudent = nameMatches[0];
            if (finalRegNo && finalRegNo !== normalizeRegNo(matchedStudent.registration_no) && !rollNumber) {
              rollNumber = finalRegNo;
            }
            finalRegNo = normalizeRegNo(matchedStudent.registration_no);
          } else if (!finalRegNo) {
            if (nameMatches.length === 0) {
              needsReview = true;
              flags.push('Needs Review: No registration number provided and no matching student found.');
            } else {
              needsReview = true;
              flags.push(`Needs Review: Ambiguous student - ${nameMatches.length} students share the name "${r.student_name || r.name}" and father name "${r.father_name}". Please choose or enter registration number.`);
            }
          } else if (!matchedStudent) {
            if (detectedUploadType === 'exam_slips' || detectedUploadType === 'exam_hall_slips' || detectedUploadType === 'admit_cards') {
              flags.push('Notice: Registration number not matched in active registry (will link by name/reg no).');
            } else {
              flags.push('Unmatched Student: Registration number not found in database. Student will be created upon confirmation.');
            }
          }
        }
      }

      return {
        ...r,
        ...(finalRegNo ? { registration_no: finalRegNo } : {}),
        ...(rollNumber ? { roll_number: rollNumber } : {}),
        ...(recBatch ? { batch: recBatch } : {}),
        student_id: matchedStudent ? matchedStudent.id : (r.student_id || null),
        flags,
        needsReview,
        hasErrors: flags.some(f => f.includes('Impossible'))
      };
    });

    // 4b. Detect students sharing same name & father name with differing registration numbers (Rule 5)
    const nameGroups = new Map();
    for (const r of validatedRecords) {
      const sName = normalizeName(r.student_name || r.name);
      const fName = normalizeName(r.father_name);
      if (!sName || !fName) continue;
      const key = `${sName}:::${fName}`;
      if (!nameGroups.has(key)) {
        nameGroups.set(key, new Set());
      }
      const reg = normalizeRegNo(r.registration_no);
      if (reg) {
        nameGroups.get(key).add(reg);
      }
    }

    let sharedCount = 0;
    for (const [key, regSet] of nameGroups.entries()) {
      if (regSet.size > 1) {
        sharedCount += regSet.size;
      }
    }

    const previewWarnings = [];
    if (sharedCount > 0) {
      previewWarnings.push(`${sharedCount} students share the same name and father name; they will be kept as separate students because their registration numbers differ.`);
    }

    const blobUrl = await archiveUploadToBlob(filePath, req.file.filename, mimeType);
    const rawTextPreview = aiExtracted.rawTextPreview || parsedFile.rawTextPreview || (parsedFile.text ? parsedFile.text.slice(0, 50000) : '');
    const fileMeta = aiExtracted.fileMeta || parsedFile.fileMeta || null;
    const columns = aiExtracted.columns || parsedFile.structuredData?.columns || null;

    // 5. Store upload record in DB with status 'preview' and explicit batch
    const [insRes] = await db.query(`
      INSERT INTO uploads (original_filename, stored_filename, file_type, instruction, detected_type, batch, record_count, status, extracted_json, admin_username)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'preview', ?, ?)
    `, [
      originalName,
      req.file.filename,
      parsedFile.fileType,
      instruction || '',
      aiExtracted.detected_type || 'marks',
      targetBatch,
      validatedRecords.length,
      JSON.stringify({ ...aiExtracted, batch: targetBatch, blobUrl, rawTextPreview, fileMeta, columns, records: validatedRecords, warnings: previewWarnings }),
      adminUser
    ]);

    const uploadId = insRes.insertId;

    await logAdminAction(adminUser, 'UPLOAD_PREVIEW', 'uploads', uploadId, `Uploaded ${originalName} with ${validatedRecords.length} records parsed for preview`, req.ip);

    return res.json({
      success: true,
      uploadId,
      blobUrl,
      filename: originalName,
      fileType: parsedFile.fileType,
      detectedType: aiExtracted.detected_type || 'marks',
      batch: targetBatch,
      summary: aiExtracted.summary,
      courseCode: aiExtracted.course_code,
      columns,
      rawTextPreview,
      fileMeta,
      warnings: previewWarnings,
      records: validatedRecords
    });
  } catch (err) {
    console.error('[Admin Portal] Error in upload:', err);
    return res.status(500).json({ success: false, error: err.message || 'File processing failed.' });
  }
}

/**
 * 3. Confirm and Save Uploaded Preview Data
 */
async function confirmUpload(req, res) {
  try {
    const { uploadId, records, detectedType, courseCode, semesterNumber, targetBatch } = req.body;
    const adminUser = req.session.admin?.username || 'admin';

    const [uploads] = await db.query('SELECT * FROM uploads WHERE id = ?', [uploadId]);
    if (uploads.length === 0) {
      return res.status(404).json({ success: false, error: 'Upload batch not found.' });
    }

    let parsedExtracted = {};
    try {
      parsedExtracted = JSON.parse(uploads[0].extracted_json || '{}');
    } catch (e) { }

    const type = String(detectedType || uploads[0].detected_type || 'marks').toLowerCase().trim();
    const semNum = Number(semesterNumber) || Number(parsedExtracted.semester_number) || Number(uploads[0].semester_number) || 1;
    const course = (courseCode || parsedExtracted.course_code || (semNum === 1 ? 'CS101' : 'CS401')).trim();
    const resolvedTargetBatch = extractBatchKey(targetBatch)
      || extractBatchKey(parsedExtracted.batch)
      || extractBatchFromInstruction(uploads[0].instruction)
      || extractBatchFromText(uploads[0].original_filename, parsedExtracted.summary)
      || null;

    let savedCount = 0;
    const recordsList = Array.isArray(records) ? records : (records && Array.isArray(records.records) ? records.records : []);

    const mapProgramCode = (raw) => {
      const s = String(raw || '').trim().toUpperCase();
      if (!s || s === 'BS COMPUTER SCIENCE' || s === 'CS') return 'BSCS';
      if (s === 'BS SOFTWARE ENGINEERING' || s === 'SE') return 'BSSE';
      if (s === 'BS ARTIFICIAL INTELLIGENCE' || s === 'AI') return 'BSAI';
      if (s === 'BS INFORMATION TECHNOLOGY' || s === 'IT') return 'BSIT';
      if (s === 'BS DATA SCIENCE' || s === 'DS') return 'BSDS';
      return s.replace(/[^A-Z0-9]/g, '').slice(0, 16) || 'BSCS';
    };

    // Handle generic raw_table exploration & edited archive saves directly
    if (type === 'raw_table') {
      savedCount = recordsList.length;
      const updatedExtracted = JSON.stringify({
        ...parsedExtracted,
        detected_type: type,
        batch: resolvedTargetBatch || parsedExtracted.batch || null,
        records: recordsList
      });
      await db.query('UPDATE uploads SET status = ?, batch = ?, record_count = ?, extracted_json = ? WHERE id = ?', ['confirmed', resolvedTargetBatch, savedCount, updatedExtracted, uploadId]);
      await logAdminAction(adminUser, 'CONFIRM_UPLOAD', 'uploads', uploadId, `Saved ${savedCount} edited table rows for upload #${uploadId}`, req.ip);
      return res.json({
        success: true,
        savedCount,
        message: `Successfully saved and archived ${savedCount} structured table rows.`
      });
    }

    // Handle registered_courses / curriculum imports directly into courses catalog
    if (type === 'registered_courses' || type === 'courses') {
      const courseVals = recordsList
        .filter(r => r.course_code)
        .map(r => [
          String(r.course_code).trim().slice(0, 16),
          cleanText(r.course_name || r.course_title || r.title || r.course_code).slice(0, 128),
          Number(r.credit_hours) || 3,
          3,
          String(r.course_code).trim().toUpperCase().endsWith('L') ? 1 : 0,
          cleanText(r.department || 'Computer Science').slice(0, 64)
        ]);
      for (let i = 0; i < courseVals.length; i += 100) {
        const chunk = courseVals.slice(i, i + 100);
        const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
        await db.query(`
          INSERT INTO courses (code, title, credit_hours, lecture_hours, lab_hours, department)
          VALUES ${ph}
          ON DUPLICATE KEY UPDATE title = VALUES(title), credit_hours = VALUES(credit_hours)
        `, chunk.flat());
        savedCount += chunk.length;
      }
      const updatedExtracted = JSON.stringify({ ...parsedExtracted, detected_type: type, batch: resolvedTargetBatch || parsedExtracted.batch || null, records: recordsList });
      await db.query('UPDATE uploads SET status = ?, batch = ?, record_count = ?, extracted_json = ? WHERE id = ?', ['confirmed', resolvedTargetBatch, savedCount, updatedExtracted, uploadId]);
      await logAdminAction(adminUser, 'CONFIRM_UPLOAD', 'uploads', uploadId, `Confirmed ${savedCount} courses for upload #${uploadId}`, req.ip);
      return res.json({ success: true, savedCount, message: `Successfully saved ${savedCount} course(s) in catalog.` });
    }

    // Pre-ensure all referenced programs exist before any student/timetable INSERT/UPDATE
    const progCodes = new Set(['BSCS']);
    for (const r of recordsList) {
      const pCode = mapProgramCode(r.program_code || r.program);
      if (pCode) progCodes.add(pCode);
    }
    for (const pCode of progCodes) {
      try {
        await db.query(`
          INSERT INTO programs (code, name, degree_title, total_credit_hours, total_semesters, department, faculty)
          VALUES (?, ?, ?, 130, 8, 'Computer Science', 'Faculty of Information Technology')
          ON DUPLICATE KEY UPDATE code = code
        `, [pCode, `Degree Program in ${pCode}`, pCode]);
      } catch (e) {}
    }

    // Pre-load existing students in one query so matching & resolution avoid N+1 remote roundtrips
    const [existingStudents] = await db.query('SELECT id, registration_no, name, father_name, batch FROM students');
    const studentByReg = new Map();
    const studentsByNames = new Map();
    for (const st of existingStudents) {
      const nr = normalizeRegNo(st.registration_no);
      if (nr) studentByReg.set(nr, st);
      const nk = `${normalizeName(st.name)}:::${normalizeName(st.father_name)}`;
      if (!studentsByNames.has(nk)) studentsByNames.set(nk, []);
      studentsByNames.get(nk).push(st);
    }

    // Helper: collapse whitespace cleanly for names stored in DB
    const cleanText = (val) => String(val || '').trim().replace(/\s+/g, ' ');

    let totalBatchSkipped = 0;

    if (type === 'students' || type === 'student_list') {
      const toInsert = [];
      const toUpdate = [];

      for (const r of recordsList) {
        let regNo = normalizeRegNo(r.registration_no);
        const sName = cleanText(r.student_name || r.name);
        const fName = cleanText(r.father_name || 'Guardian');
        const phone = String(r.phone || r.student_phone || '').trim().slice(0, 32);
        const fatherPhone = String(r.father_phone || r.guardian_phone || '').trim().slice(0, 32);
        const prog = String(r.program_code || 'BSCS').trim().toUpperCase().slice(0, 16) || 'BSCS';
        const batch = resolvedTargetBatch || extractBatchKey(r.batch) || String(r.batch || 'Fall 2024').trim().slice(0, 16) || 'Fall 2024';
        const sem = Number(r.current_semester) || 1;

        if (!regNo) {
          const allMatches = studentsByNames.get(`${normalizeName(sName)}:::${normalizeName(fName)}`) || [];
          const batchKey = extractBatchKey(batch);
          const scopedMatches = batchKey ? allMatches.filter(m => extractBatchKey(m.batch) === batchKey) : allMatches;
          if (scopedMatches.length === 1) {
            regNo = normalizeRegNo(scopedMatches[0].registration_no);
          } else {
            continue;
          }
        }

        const existing = studentByReg.get(regNo);
        if (existing) {
          const existingBatchKey = extractBatchKey(existing.batch);
          const targetKey = extractBatchKey(batch);
          if (resolvedTargetBatch && existingBatchKey && targetKey && existingBatchKey !== targetKey) {
            totalBatchSkipped++;
            continue;
          }
          toUpdate.push([sName || existing.name, fName || existing.father_name, phone, fatherPhone, prog, batch, sem, existing.id]);
        } else {
          toInsert.push([regNo, sName || 'Student', fName || 'Guardian', phone, fatherPhone, prog, batch, sem, 'Active']);
        }
      }

      // Bulk insert new students in chunks
      const chunkSize = 100;
      for (let i = 0; i < toInsert.length; i += chunkSize) {
        const chunk = toInsert.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        await db.query(`
          INSERT INTO students (registration_no, name, father_name, phone, father_phone, program_code, batch, current_semester, status)
          VALUES ${placeholders}
          ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            father_name = VALUES(father_name),
            phone = VALUES(phone),
            father_phone = VALUES(father_phone),
            program_code = VALUES(program_code),
            batch = VALUES(batch),
            current_semester = VALUES(current_semester),
            updated_at = NOW()
        `, chunk.flat());
        savedCount += chunk.length;
      }

      // Update existing students concurrently in small batches
      for (let i = 0; i < toUpdate.length; i += 20) {
        const batchUpdates = toUpdate.slice(i, i + 20);
        await Promise.all(batchUpdates.map(vals =>
          db.query(`
            UPDATE students
            SET name = ?, father_name = ?, phone = ?, father_phone = ?, program_code = ?, batch = ?, current_semester = ?, updated_at = NOW()
            WHERE id = ?
          `, vals)
        ));
        savedCount += batchUpdates.length;
      }
    } else {
      // Pre-ensure missing students and courses for marks/attendance/slips
      const coursesToEnsure = new Map();
      const defaultCourse = type === 'attendance'
        ? String(courseCode || parsedExtracted.course_code || 'OVERALL').trim().slice(0, 16)
        : (course || 'CS101').trim().slice(0, 16);
      if (defaultCourse && type !== 'timetable') {
        coursesToEnsure.set(defaultCourse, {
          title: defaultCourse === 'OVERALL' ? 'Overall Semester Attendance' : defaultCourse,
          ch: defaultCourse === 'OVERALL' ? 0 : 3
        });
      }

      const missingStudents = [];
      for (const r of recordsList) {
        const tc = (r.course_code || (type === 'timetable' ? '' : defaultCourse)).trim().slice(0, 16);
        if (tc && !coursesToEnsure.has(tc)) {
          coursesToEnsure.set(tc, {
            title: tc === 'OVERALL' ? 'Overall Semester Attendance' : cleanText(r.course_name || r.course_title || tc).slice(0, 128),
            ch: tc === 'OVERALL' ? 0 : (tc.endsWith('L') ? 1 : 3)
          });
        }
        if (Array.isArray(r.courses)) {
          for (const c of r.courses) {
            const cCode = String(c.course_code || '').trim().slice(0, 16);
            if (cCode && !coursesToEnsure.has(cCode)) {
              coursesToEnsure.set(cCode, { title: String(c.course_title || cCode).slice(0, 128), ch: cCode.endsWith('L') ? 1 : 3 });
            }
          }
        }

        if (type !== 'exam_slips' && type !== 'exam_hall_slips' && type !== 'admit_cards' && type !== 'timetable') {
          let regNo = normalizeRegNo(r.registration_no);
          if (!r.student_id && regNo && !studentByReg.has(regNo)) {
            const sName = cleanText(r.student_name || r.name) || 'New Student';
            const fName = cleanText(r.father_name) || 'Guardian';
            const prog = mapProgramCode(r.program_code || r.program);
            const batch = resolvedTargetBatch || extractBatchKey(r.batch) || String(r.batch || 'Fall 2024').trim().slice(0, 16) || 'Fall 2024';
            const phone = String(r.phone || '').trim().slice(0, 32);
            const fatherPhone = String(r.father_phone || '').trim().slice(0, 32);
            if (!missingStudents.some(ms => ms[0] === regNo)) {
              missingStudents.push([regNo, sName, fName, phone, fatherPhone, prog, batch, semNum, 'Active']);
            }
          }
        }
      }

      if (coursesToEnsure.size > 0) {
        const courseVals = Array.from(coursesToEnsure.entries()).map(([code, meta]) => [code, meta.title, meta.ch, 3, 0, 'Computer Science']);
        for (let i = 0; i < courseVals.length; i += 100) {
          const chunk = courseVals.slice(i, i + 100);
          const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
          try {
            await db.query(`
              INSERT INTO courses (code, title, credit_hours, lecture_hours, lab_hours, department)
              VALUES ${ph}
              ON DUPLICATE KEY UPDATE title = CASE WHEN VALUES(title) = courses.code THEN courses.title ELSE VALUES(title) END
            `, chunk.flat());
          } catch (e) {}
        }
      }

      if (missingStudents.length > 0) {
        for (let i = 0; i < missingStudents.length; i += 100) {
          const chunk = missingStudents.slice(i, i + 100);
          const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
          await db.query(`
            INSERT INTO students (registration_no, name, father_name, phone, father_phone, program_code, batch, current_semester, status)
            VALUES ${ph}
            ON DUPLICATE KEY UPDATE updated_at = NOW()
          `, chunk.flat());
        }
        const [reloaded] = await db.query('SELECT id, registration_no, name, father_name, batch FROM students');
        for (const st of reloaded) {
          const nr = normalizeRegNo(st.registration_no);
          if (nr) studentByReg.set(nr, st);
        }
      }

      const attendanceBulk = [];
      const resultsBulk = [];
      const semestersBulk = [];
      const slipsBulk = [];
      const timetableBulk = [];
      const timetableScopes = new Set();

      const parseTimeToken24h = (token) => {
        const m = String(token || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
        if (!m) return null;
        let hh = parseInt(m[1], 10);
        const mm = m[2];
        const ss = m[3] || '00';
        const ampm = m[4] ? m[4].toUpperCase() : '';
        if (ampm === 'PM' && hh < 12) hh += 12;
        if (ampm === 'AM' && hh === 12) hh = 0;
        return `${String(hh).padStart(2, '0')}:${mm}:${ss}`;
      };

      for (const r of recordsList) {
        let studentId = r.student_id;
        let matchedObj = null;
        let regNo = normalizeRegNo(r.registration_no || r.roll_number);
        const recBatchKey = resolvedTargetBatch || extractBatchKey(r.batch);
        if (!studentId) {
          if (regNo && studentByReg.has(regNo)) {
            matchedObj = studentByReg.get(regNo);
            studentId = matchedObj.id;
          } else {
            const rawMatches = studentsByNames.get(`${normalizeName(r.student_name || r.name)}:::${normalizeName(r.father_name)}`) || [];
            const matches = recBatchKey
              ? rawMatches.filter(m => extractBatchKey(m.batch) === recBatchKey)
              : rawMatches;
            if (matches.length === 1) {
              matchedObj = matches[0];
              studentId = matches[0].id;
              if (!regNo || type === 'exam_slips' || type === 'exam_hall_slips' || type === 'admit_cards') {
                regNo = normalizeRegNo(matches[0].registration_no);
              }
            }
          }
        } else {
          matchedObj = Array.from(studentByReg.values()).find(s => Number(s.id) === Number(studentId)) || null;
        }

        // Strict Cohort Isolation Guard: Never commit batch-targeted records onto a student from a different batch
        if (recBatchKey && matchedObj) {
          const studentBatchKey = extractBatchKey(matchedObj.batch);
          if (studentBatchKey && studentBatchKey !== recBatchKey) {
            totalBatchSkipped++;
            continue;
          }
        }

        const targetCourse = (r.course_code || defaultCourse).trim().slice(0, 16);
        const rowBatch = recBatchKey || (matchedObj ? extractBatchKey(matchedObj.batch) : null) || null;

        if (type === 'exam_slips' || type === 'exam_hall_slips' || type === 'admit_cards') {
          const sName = cleanText(r.student_name);
          const fName = cleanText(r.father_name);
          if (!studentId && sName) {
            const rawByName = studentsByNames.get(`${normalizeName(sName)}:::${normalizeName(fName)}`) || [];
            const byName = recBatchKey
              ? rawByName.filter(m => extractBatchKey(m.batch) === recBatchKey)
              : rawByName;
            if (byName.length === 1) {
              matchedObj = byName[0];
              studentId = byName[0].id;
              if (!regNo) regNo = normalizeRegNo(byName[0].registration_no);
            }
          }
          const rollNo = String(r.roll_number || r.registration_no || '').trim();
          const prog = mapProgramCode(r.program_code || r.program);
          const sem = parseInt(r.semester_number || r.semester, 10) || semNum || 8;
          const slipBatch = recBatchKey || (matchedObj ? extractBatchKey(matchedObj.batch) : null) || null;
          const venue = String(r.exam_venue || 'Sheikhupura Campus - Examination Hall').trim();
          const scheduleArr = (Array.isArray(r.schedule) && r.schedule.length) ? r.schedule : (Array.isArray(r.courses) ? r.courses : []);
          const scheduleStr = JSON.stringify(scheduleArr);
          slipsBulk.push([uploadId, studentId || null, regNo || rollNo, sName, fName, rollNo, prog, sem, slipBatch, venue, scheduleStr]);
          savedCount++;
        } else if (type === 'timetable') {
          const pCode = mapProgramCode(r.program_code || r.program || parsedExtracted.program_code);
          const sem = parseInt(r.semester_number || r.semester || parsedExtracted.semester_number, 10) || semNum || 1;
          const tBatch = resolvedTargetBatch
            || extractBatchKey(r.batch || parsedExtracted.batch)
            || extractBatchFromText(uploads[0].instruction, uploads[0].original_filename, parsedExtracted.summary)
            || null;
          const day = cleanText(r.day || r.day_of_week || 'Monday').slice(0, 16);
          const rawTime = String(r.time_slot || r.time || '09:00 AM - 10:30 AM').trim();
          const timeMatches = rawTime.match(/\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?/gi) || [];
          const startTime = parseTimeToken24h(timeMatches[0]) || '09:00:00';
          const endTime = parseTimeToken24h(timeMatches[1]) || '10:30:00';
          const tCode = (r.course_code || defaultCourse).trim().slice(0, 16);
          const tTitle = cleanText(r.course_name || r.course_title || tCode).slice(0, 128);
          const tTeacher = cleanText(r.instructor || r.teacher_name || 'Department Faculty').slice(0, 128);
          const tRoom = cleanText(r.room || r.venue || 'TBA').slice(0, 32);
          const tSec = String(r.section || 'A').trim().slice(0, 8) || 'A';
          timetableScopes.add(`${pCode}:::${sem}:::${tBatch || ''}`);
          timetableBulk.push([pCode, sem, tBatch, uploadId, tSec, day, startTime, endTime, tCode, tTitle, tTeacher, tRoom]);
          savedCount++;
        } else if (type === 'attendance') {
          if (!studentId) continue;
          const heldRaw = Number(r.attendance_held ?? r.total_classes_held ?? 0);
          const pctRaw = Number(r.attendance_percentage ?? r.percentage);
          const held = Math.max(1, Math.min(360, Math.round(heldRaw || 28)));
          let presVal = r.attendance_present ?? r.total_classes_attended;
          if ((presVal === undefined || presVal === null || presVal === '') && !isNaN(pctRaw)) {
            presVal = Math.round((pctRaw / 100) * held);
          }
          const present = Math.max(0, Math.min(held, Math.round(Number(presVal) || 0)));

          await db.query('DELETE FROM attendance WHERE student_id = ? AND course_code = ? AND upload_id = ?', [studentId, targetCourse, uploadId]);

          if (Array.isArray(r.daily_records) && r.daily_records.length > 0) {
            const baseDate = new Date();
            r.daily_records.forEach((dr, idx) => {
              let dateStr = '';
              if (/^\d{4}-\d{2}-\d{2}$/.test(String(dr.label || ''))) {
                dateStr = dr.label;
              } else {
                const dt = new Date(baseDate.getTime() - (r.daily_records.length - 1 - idx) * 86400000);
                dateStr = dt.toISOString().split('T')[0];
              }
              const daySuffix = dr.dayName ? ` (${dr.dayName})` : '';
              attendanceBulk.push([
                studentId,
                targetCourse,
                dateStr,
                dr.status || 'present',
                `Register ${dateStr}${daySuffix}`,
                uploadId,
                rowBatch
              ]);
            });
          } else if (Array.isArray(r.monthly_breakdown) && r.monthly_breakdown.length > 0) {
            for (const m of r.monthly_breakdown) {
              const mHeld = Math.max(1, Math.min(60, Math.round(Number(m.held) || Math.max(1, Math.round(held / r.monthly_breakdown.length)))));
              let mPres = m.present !== null && m.present !== undefined
                ? Math.round(Number(m.present))
                : Math.round(((Number(m.percentage) || 0) / 100) * mHeld);
              mPres = Math.max(0, Math.min(mHeld, mPres));
              const [yStr, moStr] = String(m.monthKey || '').split('-');
              const yr = parseInt(yStr, 10) || Number(m.year) || new Date().getFullYear();
              const mo = parseInt(moStr, 10) || Number(m.monthNum) || (new Date().getMonth() + 1);
              for (let d = 0; d < mHeld; d++) {
                const dayNum = Math.min(28, d + 1);
                const dateStr = `${yr}-${String(mo).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                const status = d < mPres ? 'present' : 'absent';
                attendanceBulk.push([
                  studentId,
                  targetCourse,
                  dateStr,
                  status,
                  `Imported ${m.month || mo}/${yr}: ${mPres}/${mHeld} (${m.percentage ?? Math.round((mPres / mHeld) * 100)}%)`,
                  uploadId,
                  rowBatch
                ]);
              }
            }
          } else if (r.month_key && /^\d{4}-\d{2}$/.test(r.month_key)) {
            const [yStr, moStr] = r.month_key.split('-');
            for (let d = 0; d < held; d++) {
              const dayNum = Math.min(28, d + 1);
              const dateStr = `${yStr}-${moStr}-${String(dayNum).padStart(2, '0')}`;
              const status = d < present ? 'present' : 'absent';
              attendanceBulk.push([
                studentId,
                targetCourse,
                dateStr,
                status,
                `Imported ${r.month_key}: ${present}/${held} sessions attended`,
                uploadId,
                rowBatch
              ]);
            }
          } else {
            const baseDate = new Date();
            for (let d = 0; d < held; d++) {
              const dt = new Date(baseDate.getTime() - d * 86400000);
              const dateStr = dt.toISOString().split('T')[0];
              const status = d < present ? 'present' : 'absent';
              attendanceBulk.push([
                studentId,
                targetCourse,
                dateStr,
                status,
                `Imported batch: ${present}/${held} sessions attended`,
                uploadId,
                rowBatch
              ]);
            }
          }
          savedCount++;
        } else {
          if (!studentId) continue;
          const recordSem = Number(r.semester_number || r.current_semester) || semNum;
          if (Array.isArray(r.courses) && r.courses.length > 0) {
            for (const c of r.courses) {
              const cCode = String(c.course_code || '').trim().slice(0, 16);
              if (!cCode) continue;
              const cMarks = Number(c.marks) || 0;
              const cMax = Number(c.max) || 100;
              const cPct = calculateSubjectPercentage(cMarks, cMax);
              const { grade, gradePoint } = getGradeAndPoints(cPct);
              const finalGrade = c.grade || grade;
              const isPassed = finalGrade !== 'F' && gradePoint > 0 ? 1 : 0;
              resultsBulk.push([studentId, cCode, recordSem, 0, 0, 0, 0, cMarks, cMax, cPct, finalGrade, gradePoint, isPassed, uploadId, rowBatch]);
              savedCount++;
            }
            if (r.gpa !== null && r.gpa !== undefined && !isNaN(Number(r.gpa))) {
              semestersBulk.push([studentId, recordSem, String(new Date().getFullYear()), recordSem % 2 === 1 ? 'Fall' : 'Spring', Number(r.gpa), 18, 18, rowBatch]);
            }
          } else {
            const totalMax = Number(r.total_max) || 100;
            const totalObt = Number(r.total_obtained) || 0;
            const percentage = calculateSubjectPercentage(totalObt, totalMax);
            const { grade, gradePoint } = getGradeAndPoints(percentage);
            const isPassed = gradePoint > 0 ? 1 : 0;
            resultsBulk.push([
              studentId, targetCourse, recordSem,
              Number(r.assignment_marks) || 0, Number(r.quiz_marks) || 0,
              Number(r.mid_marks) || 0, Number(r.final_marks) || 0,
              totalObt, totalMax, percentage, grade, gradePoint, isPassed, uploadId, rowBatch
            ]);
            savedCount++;
          }
        }
      }

      // Replace & commit weekly timetable slots cleanly per (program_code, semester_number, batch)
      if (timetableBulk.length > 0) {
        try {
          await db.query('ALTER TABLE timetable ADD COLUMN IF NOT EXISTS batch VARCHAR(32)');
          await db.query('ALTER TABLE timetable ADD COLUMN IF NOT EXISTS upload_id INT');
        } catch (e) {}
        for (const scope of timetableScopes) {
          const [sProg, sSem, sBatch] = scope.split(':::');
          try {
            if (sBatch) {
              await db.query(
                'DELETE FROM timetable WHERE program_code = ? AND semester_number = ? AND (batch = ? OR batch IS NULL)',
                [sProg, Number(sSem), sBatch]
              );
            } else {
              await db.query(
                "DELETE FROM timetable WHERE program_code = ? AND semester_number = ? AND (batch IS NULL OR batch = '')",
                [sProg, Number(sSem)]
              );
            }
          } catch (e) {}
        }
        for (let i = 0; i < timetableBulk.length; i += 100) {
          const chunk = timetableBulk.slice(i, i + 100);
          const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
          await db.query(`
            INSERT INTO timetable (program_code, semester_number, batch, upload_id, section, day_of_week, start_time, end_time, course_code, course_title, teacher_name, room)
            VALUES ${ph}
          `, chunk.flat());
        }
      }

      // Bulk commit slips and sync student current_semester to latest issued slip semester
      if (slipsBulk.length > 0) {
        try {
          await db.query('ALTER TABLE exam_hall_slips ADD COLUMN IF NOT EXISTS batch VARCHAR(32)');
        } catch (e) {}
      }
      for (let i = 0; i < slipsBulk.length; i += 50) {
        const chunk = slipsBulk.slice(i, i + 50);
        const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        await db.query(`
          INSERT INTO exam_hall_slips
            (upload_id, student_id, registration_no, student_name, father_name, roll_number, program_code, semester_number, batch, exam_venue, schedule_json)
          VALUES ${ph}
          ON DUPLICATE KEY UPDATE
            student_id = COALESCE(VALUES(student_id), exam_hall_slips.student_id),
            student_name = VALUES(student_name),
            father_name = VALUES(father_name),
            roll_number = VALUES(roll_number),
            program_code = VALUES(program_code),
            batch = COALESCE(VALUES(batch), exam_hall_slips.batch),
            exam_venue = VALUES(exam_venue),
            schedule_json = VALUES(schedule_json),
            upload_id = VALUES(upload_id)
        `, chunk.flat());

        for (const rowVals of chunk) {
          const slipStudentId = rowVals[1];
          const slipSem = Number(rowVals[7]) || 0;
          if (slipStudentId && slipSem > 0) {
            try {
              await db.query(
                'UPDATE students SET current_semester = CASE WHEN current_semester < ? THEN ? ELSE current_semester END WHERE id = ?',
                [slipSem, slipSem, slipStudentId]
              );
            } catch (e) {}
          }
        }
      }

      // Bulk commit attendance
      for (let i = 0; i < attendanceBulk.length; i += 100) {
        const chunk = attendanceBulk.slice(i, i + 100);
        const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
        await db.query(`
          INSERT INTO attendance (student_id, course_code, lecture_date, status, remarks, upload_id, batch)
          VALUES ${ph}
        `, chunk.flat());
      }

      // Bulk commit results
      for (let i = 0; i < resultsBulk.length; i += 100) {
        const chunk = resultsBulk.slice(i, i + 100);
        const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        await db.query(`
          INSERT INTO results (
            student_id, course_code, semester_number,
            assignment_marks, quiz_marks, mid_marks, final_marks,
            total_obtained, total_max, percentage, grade, grade_point, is_passed, upload_id, batch
          ) VALUES ${ph}
            ON DUPLICATE KEY UPDATE
              assignment_marks = VALUES(assignment_marks),
              quiz_marks = VALUES(quiz_marks),
              mid_marks = VALUES(mid_marks),
              final_marks = VALUES(final_marks),
              total_obtained = VALUES(total_obtained),
              total_max = VALUES(total_max),
              percentage = VALUES(percentage),
              grade = VALUES(grade),
              grade_point = VALUES(grade_point),
              is_passed = VALUES(is_passed),
              upload_id = VALUES(upload_id),
              batch = COALESCE(VALUES(batch), results.batch)
          `, chunk.flat());

        for (const rRow of chunk) {
          const stId = rRow[0];
          const semVal = Number(rRow[2]) || 0;
          if (stId && semVal > 0) {
            try {
              await db.query(
                'UPDATE students SET current_semester = CASE WHEN current_semester < ? THEN ? ELSE current_semester END WHERE id = ?',
                [semVal, semVal, stId]
              );
            } catch (e) {}
          }
        }
      }

      // Bulk commit semesters
      for (let i = 0; i < semestersBulk.length; i += 100) {
        const chunk = semestersBulk.slice(i, i + 100);
        const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        try {
          await db.query(`
            INSERT INTO semesters (student_id, semester_number, academic_year, term, sgpa, earned_ch, total_ch, batch)
            VALUES ${ph}
            ON DUPLICATE KEY UPDATE sgpa = VALUES(sgpa), batch = COALESCE(VALUES(batch), semesters.batch)
          `, chunk.flat());
        } catch (e) {}
      }
    }

    // Update upload status to 'confirmed' and persist edited records snapshot + batch column
    const finalUploadBatch = resolvedTargetBatch || parsedExtracted.batch || extractBatchFromText(uploads[0]?.instruction, uploads[0]?.original_filename, parsedExtracted.summary) || null;
    const updatedExtractedJson = JSON.stringify({
      ...parsedExtracted,
      detected_type: type,
      course_code: type === 'timetable' ? null : course,
      semester_number: semNum,
      batch: finalUploadBatch,
      records: recordsList
    });
    await db.query('UPDATE uploads SET status = ?, detected_type = ?, batch = ?, record_count = ?, extracted_json = ? WHERE id = ?', ['confirmed', type, finalUploadBatch, savedCount, updatedExtractedJson, uploadId]);

    await logAdminAction(adminUser, 'CONFIRM_UPLOAD', 'uploads', uploadId, `Confirmed upload #${uploadId}: ${savedCount} records committed to database`, req.ip);

    // Dispatch in-portal & desktop Web Push notifications to target batch or all students
    try {
      const { publishNotification } = require('./notificationsController');
      const typeLabels = {
        results: ['New Results Published', 'Your semester results / marks have been updated on the portal.'],
        marks: ['New Results Published', 'Your semester results / marks have been updated on the portal.'],
        attendance: ['Attendance Updated', 'Your attendance report has been updated by the Administration.'],
        hall_slips: ['Exam Admit Cards Released', 'Examination hall slips are now available on your portal.'],
        timetable: ['Weekly Timetable Updated', 'A new weekly lecture timetable has been published.'],
        exam_schedule: ['Exam Schedule Updated', 'New examination dates have been published on the portal.'],
        academic_calendar: ['Academic Calendar Updated', 'The official academic calendar has been updated.']
      };
      const [notifTitle, notifBody] = typeLabels[type] || [
        'Academic Portal Updated',
        `New ${String(type || 'academic').replace(/_/g, ' ')} records have been published.`
      ];
      await publishNotification({
        targetBatch: finalUploadBatch || null,
        type: type || 'upload',
        title: notifTitle,
        body: notifBody,
        url: '/'
      });
    } catch (_) {}

    return res.json({
      success: true,
      savedCount,
      batchSkipped: totalBatchSkipped,
      message: totalBatchSkipped > 0
        ? `Successfully confirmed and stored ${savedCount} records (${totalBatchSkipped} record(s) belonging to a different batch were blocked).`
        : `Successfully confirmed and stored ${savedCount} records in the university database.`
    });
  } catch (err) {
    console.error('[Admin Portal] Error confirming upload:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to confirm and commit data.' });
  }
}

/**
 * 4. Delete Upload and Rollback Stored Data
 */
async function deleteUpload(req, res) {
  try {
    const { id } = req.params;
    const adminUser = req.session.admin?.username || 'admin';

    // 1. Fetch upload info before deleting
    const [uploads] = await db.query('SELECT * FROM uploads WHERE id = ?', [id]);
    if (uploads.length === 0) {
      return res.status(404).json({ success: false, error: 'Upload not found.' });
    }
    const upload = uploads[0];

    // 2. Remove results created by this upload
    await db.query('DELETE FROM results WHERE upload_id = ?', [id]);
    // 3. Remove attendance created by this upload
    await db.query('DELETE FROM attendance WHERE upload_id = ?', [id]);
    // 4. Remove exam slips created by this upload
    await db.query('DELETE FROM exam_hall_slips WHERE upload_id = ?', [id]);

    // 4b. If this upload was a weekly timetable, remove ONLY this upload's batch-scoped slots
    if (String(upload.detected_type || '').toLowerCase() === 'timetable') {
      try {
        await db.query('DELETE FROM timetable WHERE upload_id = ?', [id]);
      } catch (e) {}
      try {
        const [remainingTt] = await db.query(
          "SELECT id FROM uploads WHERE id != ? AND status = 'confirmed' AND detected_type = 'timetable'",
          [id]
        );
        if (!remainingTt || remainingTt.length === 0) {
          await db.query('DELETE FROM timetable');
        } else {
          const parsed = JSON.parse(upload.extracted_json || '{}');
          const list = Array.isArray(parsed) ? parsed : (parsed.records || []);
          const fallbackBatch = extractBatchFromInstruction(upload.instruction) || extractBatchFromText(upload.original_filename, parsed.summary) || '';
          const scopes = new Set();
          for (const item of list) {
            const p = String(item.program_code || parsed.program_code || 'BSCS').trim().toUpperCase().slice(0, 16);
            const s = parseInt(item.semester_number || item.semester || parsed.semester_number, 10);
            const b = extractBatchKey(item.batch || parsed.batch) || fallbackBatch;
            if (p && s) scopes.add(`${p}:::${s}:::${b}`);
          }
          for (const sc of scopes) {
            const [p, s, b] = sc.split(':::');
            if (b) {
              await db.query('DELETE FROM timetable WHERE program_code = ? AND semester_number = ? AND batch = ?', [p, Number(s), b]);
            } else {
              await db.query("DELETE FROM timetable WHERE program_code = ? AND semester_number = ? AND (batch IS NULL OR batch = '')", [p, Number(s)]);
            }
          }
        }
      } catch (ttDelErr) {
        console.warn('Timetable cleanup warning:', ttDelErr.message);
      }
    }

    // 5. If this was a student roster upload, clean up students that have no other results or attendance
    if (upload.detected_type === 'students' || upload.detected_type === 'student_list') {
      try {
        const extracted = JSON.parse(upload.extracted_json || '{}');
        const list = Array.isArray(extracted) ? extracted : (extracted.records || []);
        for (const item of list) {
          const reg = item.registration_no;
          if (reg) {
            const [hasResults] = await db.query(`
              SELECT r.id FROM results r
              JOIN students s ON r.student_id = s.id
              WHERE s.registration_no = ?
            `, [reg]);
            if (hasResults.length === 0) {
              await db.query('DELETE FROM students WHERE registration_no = ?', [reg]);
            }
          }
        }
      } catch (e) {
        console.warn('Student cleanup warning:', e.message);
      }
    }

    // 6. Delete orphaned semesters without results
    await db.query(`
      DELETE FROM semesters sem
      WHERE NOT EXISTS (
        SELECT 1 FROM results r
        WHERE r.student_id = sem.student_id AND r.semester_number = sem.semester_number
      )
    `);

    // 7. PERMANENTLY remove the upload record from uploads table
    await db.query('DELETE FROM uploads WHERE id = ?', [id]);

    await logAdminAction(adminUser, 'DELETE_UPLOAD', 'uploads', id, `Permanently purged upload #${id} and all related records from database`, req.ip);

    return res.json({ success: true, message: `Upload #${id} and all its data have been permanently removed from database.` });
  } catch (err) {
    console.error('[Admin Portal] Delete upload error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete upload.' });
  }
}

/**
 * 5. Get Upload History
 */
async function getUploadHistory(req, res) {
  try {
    const [uploads] = await db.query("SELECT * FROM uploads WHERE status != 'deleted' ORDER BY created_at DESC");
    return res.json({ success: true, uploads });
  } catch (err) {
    console.error('[Admin Portal] Error fetching upload history:', err);
    return res.status(500).json({ success: false, error: 'Failed to load upload history.' });
  }
}

/**
 * 5b. Get Full Upload Details (For Open / Explore & Editing Any Uploaded File)
 */
async function getUploadDetails(req, res) {
  try {
    const uploadId = parseInt(req.params.id, 10);
    if (!uploadId) {
      return res.status(400).json({ success: false, error: 'Invalid upload ID.' });
    }
    const [rows] = await db.query('SELECT * FROM uploads WHERE id = ?', [uploadId]);
    if (!rows || rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Upload record not found.' });
    }

    const row = rows[0];
    let parsed = {};
    try {
      parsed = row.extracted_json ? JSON.parse(row.extracted_json) : {};
    } catch (e) {}

    const records = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
    return res.json({
      success: true,
      upload: {
        id: row.id,
        filename: row.original_filename,
        fileType: row.file_type,
        instruction: row.instruction || '',
        detectedType: row.detected_type || parsed.detected_type || 'marks',
        batch: extractBatchKey(parsed.batch) || extractBatchFromInstruction(row.instruction) || extractBatchFromText(row.original_filename, parsed.summary) || null,
        status: row.status,
        recordCount: row.record_count,
        createdAt: row.created_at,
        summary: parsed.summary || `Loaded ${records.length} record(s) from ${row.original_filename}.`,
        courseCode: parsed.course_code || null,
        columns: parsed.columns || null,
        warnings: parsed.warnings || [],
        blobUrl: parsed.blobUrl || null,
        rawTextPreview: parsed.rawTextPreview || '',
        fileMeta: parsed.fileMeta || null,
        records
      }
    });
  } catch (err) {
    console.error('[Admin Portal] Error fetching upload details:', err);
    return res.status(500).json({ success: false, error: 'Failed to load upload details.' });
  }
}

/**
 * 6. Get All Students for Management & Editing
 */
async function getAllStudents(req, res) {
  try {
    const [students] = await db.query(`
      SELECT s.*, p.name as program_name
      FROM students s
      LEFT JOIN programs p ON s.program_code = p.code
      ORDER BY s.registration_no ASC
    `);
    return res.json({ success: true, students });
  } catch (err) {
    console.error('[Admin Portal] Error loading students:', err);
    return res.status(500).json({ success: false, error: 'Failed to load students.' });
  }
}

async function getAllCourses(req, res) {
  try {
    const [courses] = await db.query('SELECT * FROM courses ORDER BY code ASC');
    return res.json({ success: true, courses });
  } catch (err) {
    console.error('[Admin Portal] Error loading courses:', err);
    return res.status(500).json({ success: false, error: 'Failed to load courses.' });
  }
}

/**
 * 6b. Delete Single Course
 */
async function deleteCourse(req, res) {
  try {
    const { code } = req.params;
    const adminUser = req.session.admin?.username || 'admin';

    // Delete dependent records first to maintain relational integrity
    await db.query('DELETE FROM results WHERE course_code = ?', [code]);
    await db.query('DELETE FROM attendance WHERE course_code = ?', [code]);
    await db.query('DELETE FROM enrollments WHERE course_code = ?', [code]);
    await db.query('DELETE FROM timetable WHERE course_code = ?', [code]);
    await db.query('DELETE FROM exam_schedule WHERE course_code = ?', [code]);
    const [result] = await db.query('DELETE FROM courses WHERE code = ?', [code]);

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: 'Course not found.' });
    }

    await logAdminAction(adminUser, 'DELETE_COURSE', 'courses', code, `Deleted course ${code} and associated records`, req.ip);

    return res.json({ success: true, message: `Course ${code} deleted successfully.` });
  } catch (err) {
    console.error('[Admin Portal] Error deleting course:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete course.' });
  }
}

/**
 * 6c. Delete All Courses
 */
async function deleteAllCourses(req, res) {
  try {
    const adminUser = req.session.admin?.username || 'admin';

    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    await db.query('DELETE FROM results');
    await db.query('DELETE FROM attendance');
    await db.query('DELETE FROM enrollments');
    await db.query('DELETE FROM timetable');
    await db.query('DELETE FROM exam_schedule');
    await db.query('DELETE FROM courses');
    await db.query('SET FOREIGN_KEY_CHECKS = 1');

    await logAdminAction(adminUser, 'DELETE_ALL_COURSES', 'courses', null, 'Deleted all courses and linked course data', req.ip);

    return res.json({ success: true, message: 'All courses and linked academic records have been permanently cleared.' });
  } catch (err) {
    console.error('[Admin Portal] Error deleting all courses:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete all courses.' });
  }
}

/**
 * 7. Manual Inline Edit: Student
 */
async function updateStudent(req, res) {
  try {
    const { id } = req.params;
    const { name, father_name, email, phone, father_phone, current_semester, status, address } = req.body;
    const adminUser = req.session.admin?.username || 'admin';

    await db.query(`
      UPDATE students
      SET name = ?, father_name = ?, email = ?, phone = ?, father_phone = ?, current_semester = ?, status = ?, address = ?
      WHERE id = ?
    `, [name, father_name, email, phone, father_phone || null, current_semester, status, address, id]);

    await logAdminAction(adminUser, 'UPDATE_STUDENT', 'students', id, `Updated student profile: ${name} (${id})`, req.ip);

    return res.json({ success: true, message: 'Student updated successfully.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to update student.' });
  }
}

/**
 * 8. Manual Inline Edit: Result Record
 */
async function updateResult(req, res) {
  try {
    const { id } = req.params;
    const { assignment_marks, quiz_marks, mid_marks, final_marks } = req.body;
    const adminUser = req.session.admin?.username || 'admin';

    const assign = Number(assignment_marks) || 0;
    const quiz = Number(quiz_marks) || 0;
    const mid = Number(mid_marks) || 0;
    const finalExam = Number(final_marks) || 0;
    const totalObtained = assign + quiz + mid + finalExam;
    const totalMax = 100;

    const percentage = calculateSubjectPercentage(totalObtained, totalMax);
    const { grade, gradePoint } = getGradeAndPoints(percentage);
    const isPassed = gradePoint > 0 ? 1 : 0;

    await db.query(`
      UPDATE results
      SET assignment_marks = ?, quiz_marks = ?, mid_marks = ?, final_marks = ?,
          total_obtained = ?, percentage = ?, grade = ?, grade_point = ?, is_passed = ?
      WHERE id = ?
    `, [assign, quiz, mid, finalExam, totalObtained, percentage, grade, gradePoint, isPassed, id]);

    await logAdminAction(adminUser, 'UPDATE_RESULT', 'results', id, `Updated marks for result record #${id} to ${totalObtained} (${grade})`, req.ip);

    return res.json({
      success: true,
      message: 'Result updated and recalculated successfully.',
      result: { totalObtained, percentage, grade, gradePoint, isPassed }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to update result.' });
  }
}

/**
 * 9. Export Data to Excel
 */
async function exportDataToExcel(req, res) {
  try {
    const { type } = req.query; // 'students', 'results', 'attendance'

    let data = [];
    let sheetName = 'Export';
    let filename = `GTIU_${type || 'Export'}_${Date.now()}.xlsx`;

    if (type === 'students') {
      sheetName = 'Students Registry';
      const [rows] = await db.query('SELECT registration_no, name, father_name, phone as student_contact, father_phone as father_contact, email, program_code, batch, current_semester, status FROM students');
      data = rows;
    } else if (type === 'results') {
      sheetName = 'Results';
      const [rows] = await db.query(`
        SELECT s.registration_no, s.name, r.course_code, r.semester_number,
               r.assignment_marks, r.quiz_marks, r.mid_marks, r.final_marks,
               r.total_obtained, r.total_max, r.percentage, r.grade, r.grade_point
        FROM results r
        JOIN students s ON r.student_id = s.id
        ORDER BY s.registration_no ASC, r.semester_number ASC
      `);
      data = rows;
    } else if (type === 'attendance') {
      sheetName = 'Attendance Summary';
      const [rows] = await db.query(`
        SELECT s.registration_no, s.name, a.course_code,
               COUNT(*) as total_classes,
               SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) as present_count,
               ROUND((SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) * 100.0) / COUNT(*), 1) as attendance_pct
        FROM attendance a
        JOIN students s ON a.student_id = s.id
        GROUP BY s.registration_no, s.name, a.course_code
      `);
      data = rows;
    } else {
      return res.status(400).send('Invalid export type specified.');
    }

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    console.error('[Admin Portal] Export error:', err);
    return res.status(500).send('Failed to export data to Excel.');
  }
}

/**
 * 10. Safe AI Admin Search (Parameterized Whitelist Queries)
 */
async function aiSearch(req, res) {
  try {
    const { query } = req.body;
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'Please enter a search query.' });
    }

    // Convert query to safe parameterized SQL via AI service
    const translated = await aiService.translateAdminNaturalSearch(query.trim());

    // Execute the safe query
    const [rows] = await db.query(translated.sql, translated.params || []);

    return res.json({
      success: true,
      query: query.trim(),
      explanation: translated.explanation,
      rowCount: rows.length,
      data: rows
    });
  } catch (err) {
    console.error('[Admin Portal] AI Search error:', err);
    return res.status(500).json({ success: false, error: 'Failed to process AI search.' });
  }
}

/**
 * 11. AI At-Risk Student Report
 */
async function getAtRiskReport(req, res) {
  try {
    const [students] = await db.query('SELECT * FROM students ORDER BY registration_no ASC');
    const flaggedList = [];

    // Batch query for fails
    const [failedRows] = await db.query("SELECT student_id, course_code FROM results WHERE grade = 'F'");
    const failMap = new Map();
    for (const f of failedRows) {
      if (!failMap.has(f.student_id)) failMap.set(f.student_id, []);
      failMap.get(f.student_id).push(f.course_code);
    }

    // Batch query for attendance
    const [attRows] = await db.query("SELECT student_id, status FROM attendance");
    const attMap = new Map();
    for (const a of attRows) {
      if (!attMap.has(a.student_id)) attMap.set(a.student_id, []);
      attMap.get(a.student_id).push(a);
    }

    // Batch query for results
    const [results] = await db.query("SELECT student_id, grade_point, total_obtained, total_max FROM results");
    const resMap = new Map();
    for (const r of results) {
      if (!resMap.has(r.student_id)) resMap.set(r.student_id, []);
      resMap.get(r.student_id).push({
        creditHours: 3,
        gradePoint: Number(r.grade_point),
        marksObtained: Number(r.total_obtained),
        totalMarks: Number(r.total_max)
      });
    }

    for (const s of students) {
      const failedCourses = failMap.get(s.id) || [];
      const studentAttRows = attMap.get(s.id) || [];
      const attMetrics = calculateAttendanceMetrics(studentAttRows);
      const studentCourses = resMap.get(s.id) || [];
      const gpaStats = calculateSemesterGPA(studentCourses);

      const hasLowCGPA = gpaStats.totalCH > 0 && gpaStats.sgpa < 2.0;
      const hasLowAttendance = attMetrics.total > 0 && attMetrics.isAtRisk;
      const hasFails = failedCourses.length > 0;

      if (hasLowCGPA || hasLowAttendance || hasFails) {
        flaggedList.push({
          student_id: s.id,
          registration_no: s.registration_no,
          name: s.name,
          father_name: s.father_name,
          program_code: s.program_code,
          cgpa: gpaStats.sgpa,
          attendance_pct: attMetrics.percentage,
          failed_courses: failedCourses,
          risk_factors: [
            ...(hasLowCGPA ? ['CGPA below 2.0 (Probation Risk)'] : []),
            ...(hasLowAttendance ? [`Attendance below 75% (${attMetrics.percentage}%)`] : []),
            ...(hasFails ? [`Failed courses: ${failedCourses.join(', ')}`] : [])
          ]
        });
      }
    }

    // Generate AI Summary of at-risk students for the Administration
    const aiSummary = await aiService.generateAtRiskSummary(flaggedList);

    return res.json({
      success: true,
      totalFlagged: flaggedList.length,
      students: flaggedList,
      aiSummary
    });
  } catch (err) {
    console.error('[Admin Portal] Error generating at-risk report:', err);
    return res.status(500).json({ success: false, error: 'Failed to generate at-risk report.' });
  }
}

/**
 * 12. Audit Log Viewer
 */
async function getAuditLogs(req, res) {
  try {
    const [logs] = await db.query('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 50');
    return res.json({ success: true, logs });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to load audit logs.' });
  }
}

/**
 * 13. Delete Single Student and Cascaded Academic Records
 */
async function deleteStudent(req, res) {
  try {
    const { id } = req.params;
    const adminUser = req.session.admin?.username || 'admin';

    const [students] = await db.query('SELECT name, registration_no FROM students WHERE id = ?', [id]);
    if (students.length === 0) {
      return res.status(404).json({ success: false, error: 'Student not found.' });
    }

    const s = students[0];

    // Delete child records first
    await db.query('DELETE FROM results WHERE student_id = ?', [id]);
    await db.query('DELETE FROM attendance WHERE student_id = ?', [id]);
    await db.query('DELETE FROM enrollments WHERE student_id = ?', [id]);
    await db.query('DELETE FROM ai_cache WHERE student_id = ?', [id]);
    await db.query('DELETE FROM students WHERE id = ?', [id]);

    await logAdminAction(adminUser, 'DELETE_STUDENT', 'students', id, `Deleted student ${s.name} (${s.registration_no}) and all associated records`, req.ip);

    return res.json({ success: true, message: `Student ${s.name} (${s.registration_no}) deleted successfully.` });
  } catch (err) {
    console.error('[Admin Portal] Error deleting student:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete student.' });
  }
}

/**
 * 14. Delete All Students and Performance Data
 */
async function deleteAllStudents(req, res) {
  try {
    const adminUser = req.session.admin?.username || 'admin';

    await db.query('DELETE FROM results');
    await db.query('DELETE FROM attendance');
    await db.query('DELETE FROM enrollments');
    await db.query('DELETE FROM semesters');
    await db.query('DELETE FROM ai_cache');
    await db.query('DELETE FROM students');

    await logAdminAction(adminUser, 'DELETE_ALL_STUDENTS', 'students', null, 'Deleted all students and related records', req.ip);

    return res.json({ success: true, message: 'All student records have been permanently cleared.' });
  } catch (err) {
    console.error('[Admin Portal] Error deleting all students:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete all students.' });
  }
}

/**
 * 15. Category-wise or Full Database Purge
 */
async function clearDatabaseCategory(req, res) {
  try {
    const { category } = req.body;
    const adminUser = req.session.admin?.username || 'admin';

    if (category === 'students') {
      await db.query('DELETE FROM results');
      await db.query('DELETE FROM attendance');
      await db.query('DELETE FROM enrollments');
      await db.query('DELETE FROM semesters');
      await db.query('DELETE FROM ai_cache');
      await db.query('DELETE FROM students');
    } else if (category === 'uploads') {
      await db.query('DELETE FROM results WHERE upload_id IS NOT NULL');
      await db.query('DELETE FROM attendance WHERE upload_id IS NOT NULL');
      await db.query('DELETE FROM uploads');
    } else if (category === 'schedules') {
      await db.query('DELETE FROM timetable');
      await db.query('DELETE FROM exam_schedule');
    } else if (category === 'courses') {
      await db.query('SET FOREIGN_KEY_CHECKS = 0');
      await db.query('DELETE FROM results');
      await db.query('DELETE FROM attendance');
      await db.query('DELETE FROM enrollments');
      await db.query('DELETE FROM timetable');
      await db.query('DELETE FROM exam_schedule');
      await db.query('DELETE FROM courses');
      await db.query('DELETE FROM programs');
      await db.query('SET FOREIGN_KEY_CHECKS = 1');
    } else if (category === 'all') {
      await db.query('SET FOREIGN_KEY_CHECKS = 0');
      await db.query('DELETE FROM results');
      await db.query('DELETE FROM attendance');
      await db.query('DELETE FROM enrollments');
      await db.query('DELETE FROM semesters');
      await db.query('DELETE FROM ai_cache');
      await db.query('DELETE FROM students');
      await db.query('DELETE FROM uploads');
      await db.query('DELETE FROM timetable');
      await db.query('DELETE FROM exam_schedule');
      await db.query('DELETE FROM courses');
      await db.query('DELETE FROM programs');
      await db.query('SET FOREIGN_KEY_CHECKS = 1');
    } else {
      return res.status(400).json({ success: false, error: 'Invalid category specified.' });
    }

    await logAdminAction(adminUser, 'CLEAR_DATABASE', category, null, `Purged database category: ${category}`, req.ip);

    return res.json({ success: true, message: `Category '${category}' data was successfully purged.` });
  } catch (err) {
    console.error('[Admin Portal] Clear category error:', err);
    return res.status(500).json({ success: false, error: 'Failed to clear category.' });
  }
}

/**
 * 16. Get Database Connection Status & Diagnostics
 */
async function getDbStatus(req, res) {
  try {
    const info = db.getConnectionInfo();
    const [[sCount]] = await db.query('SELECT COUNT(*) as c FROM students');
    const [[rCount]] = await db.query('SELECT COUNT(*) as c FROM results');
    const [[aCount]] = await db.query('SELECT COUNT(*) as c FROM attendance');
    const [[uCount]] = await db.query('SELECT COUNT(*) as c FROM uploads');
    const [[cCount]] = await db.query('SELECT COUNT(*) as c FROM courses');
    return res.json({
      success: true,
      connected: true,
      engine: info.engine,
      isMySQL: info.isMySQL,
      isPostgres: info.isPostgres,
      blobConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      status: 'connected',
      counts: {
        students: sCount?.c || 0,
        results: rCount?.c || 0,
        attendance: aCount?.c || 0,
        uploads: uCount?.c || 0,
        courses: cCount?.c || 0
      }
    });
  } catch (err) {
    const info = db.getConnectionInfo();
    return res.status(500).json({
      success: false,
      connected: false,
      engine: info.engine,
      isMySQL: false,
      isPostgres: info.isPostgres,
      blobConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      lastError: err.message || info.lastError,
      error: 'Database service unavailable'
    });
  }
}

/**
 * 17. Retry Active Cloud Database Connection
 */
async function retryDbConnection(req, res) {
  try {
    const pool = await db.tryConnectDatabase(true);
    const info = db.getConnectionInfo();
    if (pool) {
      return res.json({ success: true, connected: true, message: `Successfully connected directly to ${info.engine}!`, ...info });
    } else {
      return res.json({ success: false, connected: false, error: info.lastError || `Could not connect to ${info.engine} server.`, ...info });
    }
  } catch (err) {
    return res.status(500).json({ success: false, connected: false, error: err.message });
  }
}

/**
 * 18. Faculty & Slate Management (Admin)
 */
async function getTeachers(req, res) {
  try {
    const [teachers] = await db.query(
      `SELECT t.*,
              (SELECT COUNT(*) FROM teacher_course_assignments tca WHERE tca.teacher_id = t.id) as assigned_courses_count
       FROM teachers t
       ORDER BY t.name ASC`
    );

    for (const t of teachers) {
      delete t.password_hash;
      const [assignments] = await db.query(
        `SELECT tca.id as assignment_id, tca.course_code, tca.section, c.title as course_title
         FROM teacher_course_assignments tca
         LEFT JOIN courses c ON tca.course_code = c.code
         WHERE tca.teacher_id = ?`,
        [t.id]
      );
      t.assignments = assignments;
    }

    return res.json({ success: true, teachers });
  } catch (err) {
    console.error('[Admin] Error getting teachers:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve teachers.' });
  }
}

async function createTeacher(req, res) {
  try {
    const { teacher_id, name, email, password, department, designation, phone, office_room } = req.body;
    if (!teacher_id || !name || !email || !password) {
      return res.status(400).json({ success: false, error: 'Teacher ID, Name, Email, and Password are required.' });
    }

    const bcrypt = require('bcryptjs');
    const passwordHash = bcrypt.hashSync(password, 10);

    const [existing] = await db.query('SELECT id FROM teachers WHERE teacher_id = ? OR email = ?', [teacher_id, email]);
    if (existing.length > 0) {
      return res.status(400).json({ success: false, error: 'A teacher with this Teacher ID or Email already exists.' });
    }

    const [result] = await db.query(
      `INSERT INTO teachers (teacher_id, name, email, password_hash, department, designation, phone, office_room, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active')`,
      [
        teacher_id.trim().toUpperCase(),
        name.trim(),
        email.trim().toLowerCase(),
        passwordHash,
        department || 'Department of Computer Science',
        designation || 'Assistant Professor',
        phone || null,
        office_room || null
      ]
    );

    const adminUser = req.session.admin?.username || 'admin';
    await logAdminAction(adminUser, 'CREATE_TEACHER', 'teachers', result.insertId, `Created faculty account: ${name} (${teacher_id})`, req.ip);

    return res.json({ success: true, message: `Teacher ${name} added successfully!`, teacherId: result.insertId });
  } catch (err) {
    console.error('[Admin] Error creating teacher:', err);
    return res.status(500).json({ success: false, error: 'Failed to create teacher account.' });
  }
}

async function updateTeacher(req, res) {
  try {
    const { id } = req.params;
    const { name, email, department, designation, phone, office_room, status, password } = req.body;

    const [t] = await db.query('SELECT * FROM teachers WHERE id = ?', [id]);
    if (t.length === 0) return res.status(404).json({ success: false, error: 'Teacher not found.' });

    let passUpdate = '';
    const params = [
      name || t[0].name,
      email || t[0].email,
      department || t[0].department,
      designation || t[0].designation,
      phone || t[0].phone,
      office_room || t[0].office_room,
      status || t[0].status
    ];

    if (password && password.trim().length >= 4) {
      const bcrypt = require('bcryptjs');
      const hash = bcrypt.hashSync(password.trim(), 10);
      passUpdate = ', password_hash = ?';
      params.push(hash);
    }
    params.push(id);

    await db.query(
      `UPDATE teachers SET name = ?, email = ?, department = ?, designation = ?, phone = ?, office_room = ?, status = ? ${passUpdate} WHERE id = ?`,
      params
    );

    const adminUser = req.session.admin?.username || 'admin';
    await logAdminAction(adminUser, 'UPDATE_TEACHER', 'teachers', id, `Updated faculty account: ${name || t[0].name}`, req.ip);

    return res.json({ success: true, message: 'Teacher profile updated successfully.' });
  } catch (err) {
    console.error('[Admin] Error updating teacher:', err);
    return res.status(500).json({ success: false, error: 'Failed to update teacher profile.' });
  }
}

async function deleteTeacher(req, res) {
  try {
    const { id } = req.params;
    const [t] = await db.query('SELECT name FROM teachers WHERE id = ?', [id]);
    if (t.length === 0) return res.status(404).json({ success: false, error: 'Teacher not found.' });

    await db.query('DELETE FROM teachers WHERE id = ?', [id]);

    const adminUser = req.session.admin?.username || 'admin';
    await logAdminAction(adminUser, 'DELETE_TEACHER', 'teachers', id, `Deleted teacher ${t[0].name}`, req.ip);

    return res.json({ success: true, message: `Teacher ${t[0].name} deleted successfully.` });
  } catch (err) {
    console.error('[Admin] Error deleting teacher:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete teacher.' });
  }
}

async function assignCourseToTeacher(req, res) {
  try {
    const { id } = req.params;
    const { course_code, section, academic_year, term } = req.body;

    if (!course_code) return res.status(400).json({ success: false, error: 'Course code is required.' });

    const [existing] = await db.query(
      'SELECT id FROM teacher_course_assignments WHERE teacher_id = ? AND course_code = ?',
      [id, course_code]
    );

    if (existing.length > 0) {
      return res.status(400).json({ success: false, error: 'Course already assigned to this teacher.' });
    }

    const { getCurrentAcademicSession } = require('../utils/academicTime');
    await db.query(
      `INSERT INTO teacher_course_assignments (teacher_id, course_code, section, academic_year, term)
       VALUES (?, ?, ?, ?, ?)`,
      [id, course_code, section || 'A', academic_year || getCurrentAcademicSession(), term || 'Fall']
    );

    // Auto-create course group conversation on Slate if not yet created
    const [conv] = await db.query("SELECT id FROM conversations WHERE type = 'course_group' AND course_code = ?", [course_code]);
    if (conv.length === 0) {
      const [c] = await db.query('SELECT title FROM courses WHERE code = ?', [course_code]);
      const title = c.length > 0 ? `${course_code} - ${c[0].title}` : course_code;
      await db.query(
        "INSERT INTO conversations (type, course_code, title, last_message_text, last_message_at) VALUES ('course_group', ?, ?, 'Welcome to the course communication slate.', NOW())",
        [course_code, title]
      );
    }

    return res.json({ success: true, message: `Course ${course_code} assigned successfully!` });
  } catch (err) {
    console.error('[Admin] Error assigning course:', err);
    return res.status(500).json({ success: false, error: 'Failed to assign course.' });
  }
}

async function removeCourseAssignment(req, res) {
  try {
    const { assignmentId } = req.params;
    await db.query('DELETE FROM teacher_course_assignments WHERE id = ?', [assignmentId]);
    return res.json({ success: true, message: 'Course assignment removed.' });
  } catch (err) {
    console.error('[Admin] Error removing course assignment:', err);
    return res.status(500).json({ success: false, error: 'Failed to remove assignment.' });
  }
}

async function getSlateOverview(req, res) {
  try {
    const [[teachersCount]] = await db.query("SELECT COUNT(*) as count FROM teachers WHERE status = 'Active'");
    const [[convsCount]] = await db.query('SELECT COUNT(*) as count FROM conversations');
    const [[msgsCount]] = await db.query('SELECT COUNT(*) as count FROM messages');
    const [[materialsCount]] = await db.query('SELECT COUNT(*) as count FROM course_materials');
    const [[submissionsCount]] = await db.query('SELECT COUNT(*) as count FROM assignment_submissions');
    const [[meetingsCount]] = await db.query("SELECT COUNT(*) as count FROM meeting_requests WHERE status = 'pending'");
    const [[reportsCount]] = await db.query("SELECT COUNT(*) as count FROM message_reports WHERE status = 'pending'");

    return res.json({
      success: true,
      stats: {
        activeTeachers: teachersCount?.count || 0,
        conversations: convsCount?.count || 0,
        messagesSent: msgsCount?.count || 0,
        materialsUploaded: materialsCount?.count || 0,
        studentSubmissions: submissionsCount?.count || 0,
        pendingMeetings: meetingsCount?.count || 0,
        pendingReports: reportsCount?.count || 0
      }
    });
  } catch (err) {
    console.error('[Admin] Error getting slate overview:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve slate overview.' });
  }
}

async function impersonateTeacher(req, res) {
  try {
    const { id } = req.params;
    const [t] = await db.query('SELECT * FROM teachers WHERE id = ?', [id]);
    if (t.length === 0) return res.status(404).json({ success: false, error: 'Teacher not found.' });

    const teacher = t[0];
    req.session.teacher = {
      id: teacher.id,
      teacher_id: teacher.teacher_id,
      name: teacher.name,
      email: teacher.email,
      department: teacher.department,
      designation: teacher.designation,
      status: teacher.status
    };

    return res.json({ success: true, redirectUrl: '/teacher' });
  } catch (err) {
    console.error('[Admin] Error impersonating teacher:', err);
    return res.status(500).json({ success: false, error: 'Failed to access teacher portal.' });
  }
}

module.exports = {
  getDashboardStats,
  uploadFile,
  confirmUpload,
  deleteUpload,
  getUploadHistory,
  getUploadDetails,
  getAllStudents,
  getAllCourses,
  deleteCourse,
  deleteAllCourses,
  updateStudent,
  deleteStudent,
  deleteAllStudents,
  clearDatabaseCategory,
  updateResult,
  exportDataToExcel,
  aiSearch,
  getAtRiskReport,
  getAuditLogs,
  getDbStatus,
  retryDbConnection,
  getTeachers,
  createTeacher,
  updateTeacher,
  deleteTeacher,
  assignCourseToTeacher,
  removeCourseAssignment,
  getSlateOverview,
  impersonateTeacher
};

