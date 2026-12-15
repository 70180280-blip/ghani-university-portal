const fs = require('fs');
const path = require('path');
const { extractBatchKey, extractBatchFromText } = require('../utils/batch');
const { parseAttendanceFromMatrix, parseAttendanceFromPdfText } = require('./attendanceParser');

/**
 * Ensure global browser-like geometry polyfills exist on serverless Node runtimes (Vercel Lambda)
 * so pdfjs-dist / pdf-parse never throws ReferenceError during PDF font/canvas initialization.
 */
function ensurePdfPolyfills() {
  if (typeof global.DOMMatrix === 'undefined') {
    global.DOMMatrix = class DOMMatrix {
      constructor() {
        this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
        this.m11 = 1; this.m12 = 0; this.m13 = 0; this.m14 = 0;
        this.m21 = 0; this.m22 = 1; this.m23 = 0; this.m24 = 0;
        this.m31 = 0; this.m32 = 0; this.m33 = 1; this.m34 = 0;
        this.m41 = 0; this.m42 = 0; this.m43 = 0; this.m44 = 1;
      }
    };
  }
  if (typeof global.Path2D === 'undefined') {
    global.Path2D = class Path2D {
      addPath() {} closePath() {} moveTo() {} lineTo() {}
      bezierCurveTo() {} quadraticCurveTo() {} arc() {} rect() {}
    };
  }
  if (typeof global.ImageData === 'undefined') {
    global.ImageData = class ImageData {
      constructor(dataOrWidth, widthOrHeight, height) {
        if (typeof dataOrWidth === 'number') {
          this.width = dataOrWidth;
          this.height = widthOrHeight || 0;
          this.data = new Uint8ClampedArray(this.width * this.height * 4);
        } else {
          this.data = dataOrWidth;
          this.width = widthOrHeight || 0;
          this.height = height || 0;
        }
      }
    };
  }
}

function safeDecodePdfToken(raw) {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch (e) {
    try {
      return decodeURIComponent(raw.replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
    } catch (e2) {
      return raw;
    }
  }
}

let workerInitialized = false;
function initPdfParseWorker(pdfModule) {
  if (workerInitialized || !pdfModule || !pdfModule.PDFParse || typeof pdfModule.PDFParse.setWorker !== 'function') {
    return;
  }
  try {
    const workerMod = require('pdf-parse/worker');
    if (workerMod && typeof workerMod.getData === 'function') {
      pdfModule.PDFParse.setWorker(workerMod.getData());
      workerInitialized = true;
    }
  } catch (err) {
    console.warn('[PDF] Could not register inline pdf-parse/worker:', err.message);
  }
}

/**
 * Extract reading-order text from a PDF buffer using pure-Node pdf2json (no web worker or native canvas needed).
 */
async function extractWithPdf2Json(dataBuffer) {
  const PDFParser = require('pdf2json');
  const parser = new PDFParser();

  const pdfData = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('pdf2json timeout after 15s')), 15000);
    parser.on('pdfParser_dataError', (errData) => {
      clearTimeout(timer);
      reject(errData?.parserError || errData || new Error('pdf2json parse failure'));
    });
    parser.on('pdfParser_dataReady', (data) => {
      clearTimeout(timer);
      resolve(data);
    });
    parser.parseBuffer(dataBuffer);
  });

  const rawPages = Array.isArray(pdfData?.Pages) ? pdfData.Pages : [];
  const pageTexts = rawPages.map((page) => {
    const items = (page.Texts || [])
      .map((t) => ({
        x: Number(t.x) || 0,
        y: Number(t.y) || 0,
        text: safeDecodePdfToken((t.R || []).map((r) => r.T || '').join(''))
      }))
      .filter((t) => t.text.length > 0)
      .sort((a, b) => {
        if (Math.abs(a.y - b.y) <= 0.42) return a.x - b.x;
        return a.y - b.y;
      });

    const rows = [];
    for (const item of items) {
      if (!rows.length || Math.abs(rows[rows.length - 1].y - item.y) > 0.42) {
        rows.push({ y: item.y, items: [item] });
      } else {
        rows[rows.length - 1].items.push(item);
      }
    }

    return rows
      .map((row) => {
        row.items.sort((a, b) => a.x - b.x);
        let line = '';
        let prevEnd = null;
        for (const it of row.items) {
          const piece = it.text;
          if (!line) {
            line = piece;
          } else {
            const gap = prevEnd !== null ? (it.x - prevEnd) : 0;
            line += (gap > 1.6 ? '  ' : ' ') + piece;
          }
          // Rough horizontal advance estimate in pdf2json coordinates (~0.45 units per char)
          prevEnd = it.x + Math.max(piece.length * 0.35, 0.5);
        }
        return line.replace(/[ \t]{3,}/g, '  ').trim();
      })
      .filter(Boolean)
      .join('\n');
  });

  return {
    text: pageTexts.filter(Boolean).join('\n\n'),
    pageCount: rawPages.length,
    pages: pageTexts
  };
}

/**
 * Extract text using pdf-parse v1 or v2 (with inline base64 worker so Vercel /var/task never loses ./pdf.worker.mjs).
 */
async function extractWithPdfParse(dataBuffer, pdfModule) {
  if (!pdfModule) return { text: '', pageCount: 0 };
  ensurePdfPolyfills();
  initPdfParseWorker(pdfModule);

  if (typeof pdfModule === 'function') {
    const data = await pdfModule(dataBuffer);
    return { text: data?.text || '', pageCount: data?.numpages || 0 };
  }

  if (pdfModule.PDFParse) {
    const parser = new pdfModule.PDFParse({ data: dataBuffer });
    try {
      await parser.load();
      const textResult = await parser.getText();
      const text = typeof textResult === 'string' ? textResult : (textResult?.text || '');
      const pageCount = textResult?.total || textResult?.numpages || 0;
      return { text, pageCount };
    } finally {
      try { await parser.destroy(); } catch (e) {}
    }
  }

  return { text: '', pageCount: 0 };
}

/**
 * Universal Exam Hall Slip / Admit Card parser supporting flexible label ordering and paper schedules.
 */
function parseExamHallSlipsUniversal(fullText, originalName = '') {
  if (!fullText || typeof fullText !== 'string') return null;

  let rawBlocks = fullText.split(/EXAM\s*HALL\s*SLIP|ADMIT\s*CARD|ROLL\s*NUMBER\s*SLIP/i).slice(1);
  if (rawBlocks.length === 0) {
    // Fallback: split by recurring Student Name blocks if heading was slightly different
    const studentSplit = fullText.split(/(?=\bStudent\s+Name\s*:?\s*[A-Za-z])/i).filter(b => /Student\s+Name/i.test(b));
    if (studentSplit.length > 0 && /Exam|Paper|Schedule|Hall|Venue|Roll/i.test(fullText)) {
      rawBlocks = studentSplit;
    }
  }
  if (rawBlocks.length === 0) return null;

  const records = [];
  const monthNames = /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i;

  for (const block of rawBlocks) {
    const cleaned = block.replace(/\r/g, '');
    const examTitleMatch = cleaned.match(/\|\s*([^\n\r]+Examination[^\n\r]*)/i) ||
      fullText.match(/(?:Fall|Spring|Summer)\s+\d{4}[^\n\r]*Examination[^\n\r]*/i);
    const examTitle = examTitleMatch ? examTitleMatch[1 ? (examTitleMatch[1] ? 1 : 0) : 0].trim() : 'End Semester Examination';

    const extractField = (regex) => {
      const m = cleaned.match(regex);
      if (!m || !m[1]) return '';
      return m[1]
        .replace(/\b(?:Affix\s+photograph|Photo|Status\s*:.*|Invigilator.*)$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
    };

    const studentName = extractField(/Student\s+Name\s*:?\s*([^\r\n]+)/i);
    const fatherName = extractField(/Father(?:'?s)?\s+Name\s*:?\s*([^\r\n]+)/i);
    const rollMatchVal = extractField(/Roll\s+(?:Number|No\.?)\s*:?\s*([^\r\n]+)/i);
    const cleanRoll = rollMatchVal.split(/\s+/)[0] || '';

    let regRaw = extractField(/Registration\s*(?:No\.?|Number|#)\s*:?\s*([^\r\n]*)/i);
    // Reject accidental capture of next label if Registration No. line was blank
    if (/^(?:Roll|Student|Father|Program|Semester|Exam|Affix)/i.test(regRaw)) {
      regRaw = '';
    }
    let cleanReg = regRaw ? regRaw.split(/\s+/)[0].replace(/[^A-Za-z0-9-]/g, '') : '';

    // Secondary lookup inside block for standalone registration numbers (e.g. 418414 printed at end/edge of slip)
    if (!cleanReg) {
      const lines = cleaned.split('\n').map(l => l.trim()).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        const token = lines[i];
        if (
          token !== cleanRoll &&
          (/^[0-9]{4,10}$/.test(token) || /^[A-Z]{2,6}[-_][0-9]{2,8}$/i.test(token)) &&
          !/^20\d{2}$/.test(token)
        ) {
          cleanReg = token;
          break;
        }
      }
    }

    const programRaw = extractField(/(?:^|\n)\s*Program\s*:?\s*([^\r\n]+)/i);
    const semesterRaw = extractField(/(?:^|\n)\s*Semester\s*:?\s*([^\r\n]+)/i) || extractField(/\bSemester\s*:?\s*([0-9]+)\b/i);
    const venueRaw = extractField(/(?:^|\n)\s*(?:Exam\s+Venue|Examination\s+Hall|Venue)\s*:?\s*([^\r\n]+)/i);
    const statusRaw = extractField(/Status\s*:?\s*([^\r\n]+)/i);

    const courses = [];
    const seenCourses = new Set();

    // Pattern 1: "# Date Day Time Code Title" (supports alphanumeric codes like CS4E2, CS405, HUM401, AI-401)
    const p1 = /([0-9]{1,2})\s+([0-9]{1,2}[-\/][A-Za-z0-9]{2,3}[-\/][0-9]{2,4})\s+([A-Za-z]+)\s+([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))\s+([A-Za-z]{2,6}[-\s]?[0-9][A-Za-z0-9]*)\s+([^\r\n]+)/gi;
    let m;
    while ((m = p1.exec(cleaned)) !== null) {
      const code = m[5].replace(/\s+/g, '').trim();
      let title = m[6].replace(/\s*Invigilator\s*Sign.*$/i, '').replace(/\s+/g, ' ').trim();
      const key = `${code}|${m[2]}`;
      if (!seenCourses.has(key)) {
        seenCourses.add(key);
        courses.push({
          sr: parseInt(m[1], 10) || (courses.length + 1),
          date: m[2].trim(),
          day: m[3].trim(),
          time: m[4].replace(/\s+/g, ' ').trim(),
          course_code: code,
          course_title: title
        });
      }
    }

    // Pattern 2 fallback: "Date Time Code Title" without day or serial
    if (courses.length === 0) {
      const p2 = /([0-9]{1,2}[-\/](?:[A-Za-z]{3}|[0-9]{1,2})[-\/][0-9]{2,4})\s+(?:([A-Za-z]{3,9})\s+)?([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))\s+([A-Za-z]{2,6}[-\s]?[0-9][A-Za-z0-9]*)\s+([^\r\n]+)/gi;
      while ((m = p2.exec(cleaned)) !== null) {
        const code = m[4].trim();
        const title = m[5].replace(/\s*Invigilator\s*Sign.*$/i, '').replace(/\s+/g, ' ').trim();
        const key = `${code}|${m[1]}`;
        if (!seenCourses.has(key) && (monthNames.test(m[1]) || /\d/.test(m[1]))) {
          seenCourses.add(key);
          courses.push({
            sr: courses.length + 1,
            date: m[1].trim(),
            day: (m[2] || '').trim(),
            time: m[3].replace(/\s+/g, ' ').trim(),
            course_code: code,
            course_title: title
          });
        }
      }
    }

    if (studentName && (cleanReg || cleanRoll || courses.length > 0)) {
      records.push({
        registration_no: cleanReg || cleanRoll,
        roll_number: cleanRoll || cleanReg,
        student_name: studentName,
        father_name: fatherName,
        program: programRaw,
        semester: semesterRaw,
        exam_venue: venueRaw,
        exam_title: examTitle,
        status: statusRaw || 'Issued',
        courses
      });
    }
  }

  if (records.length === 0) return null;

  return {
    detected_type: 'exam_slips',
    course_code: null,
    summary: `Verified & extracted ${records.length} Examination Hall Slip(s) (${records[0].semester ? 'Semester ' + records[0].semester : 'Exam Schedule'}) with ${records.reduce((s, r) => s + (r.courses?.length || 0), 0)} paper entries.`,
    warnings: [],
    records
  };
}

function normalizeHeaderKey(h, idx) {
  const cleaned = String(h || '').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || `col_${idx + 1}`;
}

function splitRowSmart(line) {
  if (!line) return [];
  if (line.includes('\t')) return line.split('\t').map(c => c.trim());
  if (line.includes('|')) return line.split('|').map(c => c.trim()).filter((_, idx, arr) => !(idx === 0 && !arr[0]) && !(idx === arr.length - 1 && !arr[arr.length - 1]));
  if (line.includes(';')) return line.split(';').map(c => c.trim());
  const commaCount = (line.match(/,/g) || []).length;
  if (commaCount >= 1 && !/\d,\d{3}/.test(line)) {
    return line.split(',').map(c => c.trim());
  }
  if (/\s{2,}/.test(line)) {
    return line.split(/\s{2,}/).map(c => c.trim());
  }
  return [line.trim()];
}

const WEEKDAY_CANONICAL = {
  monday: 'Monday', mon: 'Monday',
  tuesday: 'Tuesday', tue: 'Tuesday', tues: 'Tuesday',
  wednesday: 'Wednesday', wed: 'Wednesday',
  thursday: 'Thursday', thu: 'Thursday', thur: 'Thursday', thurs: 'Thursday',
  friday: 'Friday', fri: 'Friday',
  saturday: 'Saturday', sat: 'Saturday',
  sunday: 'Sunday', sun: 'Sunday'
};

function normalizeWeekdayHeader(cell) {
  const clean = String(cell || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  return WEEKDAY_CANONICAL[clean] || null;
}

/**
 * Parse RFC-4180 CSV text safely keeping quoted multiline cells intact (essential for 2D timetable grids).
 */
function parseCsvWithQuotesToMatrix(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(csvText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(c => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(c => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Parse 2D horizontal Weekly Timetable matrices (e.g. Time Slot | Period | Monday | Tuesday | ... | Friday)
 * into standardized timetable slot objects.
 */
function parseWeeklyGridTimetableFromMatrix(cleanRows, contextName = '') {
  if (!Array.isArray(cleanRows) || cleanRows.length < 2) return null;

  let gridHeaderIdx = -1;
  let dayCols = [];

  for (let i = 0; i < Math.min(cleanRows.length, 15); i++) {
    const rowJoinedLower = cleanRows[i].join(' ').toLowerCase();
    // Never mistake a daily attendance register (30 day weekday sub-row) for a weekly timetable
    if (/attendance\s*register|present\s*\(p\)|absent\s*\(a\)|working\s*days/i.test(rowJoinedLower)) {
      return null;
    }
    const foundDays = [];
    cleanRows[i].forEach((cell, colIdx) => {
      const dayName = normalizeWeekdayHeader(cell);
      if (dayName) foundDays.push({ colIdx, dayName });
    });
    if (foundDays.length >= 3 && foundDays.length <= 7) {
      gridHeaderIdx = i;
      dayCols = foundDays;
      break;
    }
  }

  if (gridHeaderIdx === -1) return null;

  const bannerText = cleanRows.slice(0, gridHeaderIdx).flat().join(' ') + ' ' + contextName;
  if (/attendance\s*register|legend:\s*p\s*=\s*present|monthly\s*(?:student\s*)?attendance/i.test(bannerText)) {
    return null;
  }
  let detectedProgram = 'BSCS';
  if (/BS\s*Software\s*Engineering|\bBSSE\b/i.test(bannerText)) detectedProgram = 'BSSE';
  else if (/BS\s*Artificial\s*Intelligence|\bBSAI\b/i.test(bannerText)) detectedProgram = 'BSAI';
  else if (/BS\s*Information\s*Technology|\bBSIT\b/i.test(bannerText)) detectedProgram = 'BSIT';
  else if (/BS\s*Data\s*Science|\bBSDS\b/i.test(bannerText)) detectedProgram = 'BSDS';

  const semMatch = bannerText.match(/Semester\s*[:#-]?\s*([0-9]+)/i);
  const detectedSemester = semMatch ? (parseInt(semMatch[1], 10) || 1) : 1;
  const detectedBatch = extractBatchFromText(bannerText, contextName);

  const headersLower = cleanRows[gridHeaderIdx].map(h => String(h || '').toLowerCase());
  const firstDayCol = dayCols[0].colIdx;
  let timeCol = headersLower.findIndex((h, idx) => idx < firstDayCol && /time|slot|timing/i.test(h));
  if (timeCol === -1) timeCol = 0;
  const periodCol = headersLower.findIndex((h, idx) => idx < firstDayCol && idx !== timeCol && /period|session|lecture/i.test(h));

  const records = [];
  for (let rIdx = gridHeaderIdx + 1; rIdx < cleanRows.length; rIdx++) {
    const r = cleanRows[rIdx];
    const rowJoined = r.join(' ').trim();
    if (!rowJoined) continue;

    // Stop when reaching a secondary summary/courses table below the weekly timetable grid
    if (/^(?:CURRENT\s+SEMESTER.*SUMMARY|COURSE\s+CODE\b|TOTAL\b)/i.test(rowJoined) ||
        (/course\s*code/i.test(r[0] || '') && /course\s*title/i.test(r[1] || ''))) {
      break;
    }

    const timeSlot = String(r[timeCol] || '').trim();
    const periodLabel = periodCol !== -1 ? String(r[periodCol] || '').trim() : '';

    // Skip lunch/prayer break rows so they don't pollute class counts or fail course FKs
    if (/break|lunch|prayer/i.test(`${periodLabel} ${r[dayCols[0].colIdx] || ''}`)) {
      continue;
    }

    if (!timeSlot) continue;

    for (const { colIdx, dayName } of dayCols) {
      const cell = String(r[colIdx] || '').trim();
      if (!cell || /^(?:free\b|library\s*study|no\s+(?:class|lecture|afternoon|lab)\b|off\b|n\/a\b|-+|tba\b|none\b)/i.test(cell)) {
        continue;
      }

      // Extract bracketed annotation e.g. "[Theory Lecture | Room CS-102]" or "[Lab (Practical) | Networks Lab 3]"
      let bracketText = '';
      const bracketMatch = cell.match(/\[([^\]]+)\]/);
      if (bracketMatch) {
        bracketText = bracketMatch[1].trim();
      }
      const mainText = cell.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
      if (!mainText || /^(?:free\b|library\b|break\b|lunch\b|no\s+(?:class|lecture|afternoon|lab)\b)/i.test(mainText)) continue;

      let courseCode = '';
      let courseTitle = mainText;
      const codeMatch = mainText.match(/^([A-Za-z]{2,6}[-\s]?[0-9][A-Za-z0-9]*)\s*[-:–]\s*(.+)$/);
      if (codeMatch) {
        courseCode = codeMatch[1].replace(/\s+/g, '').toUpperCase().trim();
        courseTitle = codeMatch[2].trim();
      } else {
        const prefixCode = mainText.match(/\b([A-Za-z]{2,5}[-]?[0-9]{2,4}[A-Za-z0-9]*)\b/);
        courseCode = prefixCode ? prefixCode[1].toUpperCase() : 'CS101';
      }

      let room = 'TBA';
      let instructor = periodLabel || 'Department Faculty';
      const isGenericType = (p) => /^(?:lab\s*\(practical\)|practical\s*lab|theory\s*lecture|tutorial.*|project\s*\/?\s*supervision|lecture)$/i.test(String(p || '').trim());
      const isLocation = (p) => /room|hall|lab|block|auditorium|center|campus|cs-\d+/i.test(String(p || '').trim());
      if (bracketText) {
        const parts = bracketText.split('|').map(p => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const roomPart = parts.find(p => !isGenericType(p) && isLocation(p)) || parts.find(p => isLocation(p));
          if (roomPart) {
            room = roomPart;
            instructor = parts.filter(p => p !== roomPart).join(' / ') || instructor;
          } else {
            instructor = parts[0];
            room = parts[1];
          }
        } else if (parts.length === 1) {
          if (!isGenericType(parts[0]) && isLocation(parts[0])) {
            room = parts[0];
          } else {
            instructor = parts[0];
          }
        }
      }

      records.push({
        _row_index: records.length + 1,
        day: dayName,
        time_slot: timeSlot,
        period: periodLabel,
        course_code: courseCode,
        course_name: courseTitle,
        instructor,
        room,
        program_code: detectedProgram,
        semester_number: detectedSemester,
        batch: detectedBatch || undefined,
        section: 'A'
      });
    }
  }

  if (records.length === 0) return null;

  return {
    detected_type: 'timetable',
    program_code: detectedProgram,
    semester_number: detectedSemester,
    batch: detectedBatch || undefined,
    summary: `Extracted ${records.length} scheduled weekly lecture/lab slot(s) for ${detectedProgram} Semester ${detectedSemester}${detectedBatch ? ` (Batch ${detectedBatch})` : ''}.`,
    warnings: [],
    records
  };
}

/**
 * Convert an array-of-arrays (from XLSX sheet or CSV/text table) into a typed university dataset
 * OR a dynamic raw_table so ANY uploaded file is browseable and editable!
 */
function classifyAndBuildRecordsFromMatrix(rows, contextName = '') {
  const cleanRows = (rows || [])
    .map(r => (Array.isArray(r) ? r.map(c => String(c ?? '').trim()) : []))
    .filter(r => r.some(c => c.length > 0));

  if (cleanRows.length === 0) return null;

  // 0) Priority check: 2D Weekly Matrix Grid Timetable (Time Slot | Period | Monday..Friday)
  const weeklyGrid = parseWeeklyGridTimetableFromMatrix(cleanRows, contextName);
  if (weeklyGrid) return weeklyGrid;

  // Locate best header row: prefer rows containing multiple column header keywords over merged banner titles
  let headerIdx = -1;
  let bestScore = -1;
  const headerKeywords = /^(?:reg|roll|student|name|father|course|code|title|day|time|slot|room|held|present|attendance|marks|mid|final|quiz|assign|credit|semester|program|batch)/i;

  for (let i = 0; i < Math.min(cleanRows.length, 14); i++) {
    const nonEmpty = cleanRows[i].filter(c => c.length > 0);
    const alphaCount = nonEmpty.filter(c => /[a-zA-Z]{2,}/.test(c)).length;
    if (nonEmpty.length < 2 || alphaCount < 2) continue;
    const kwHits = nonEmpty.filter(c => headerKeywords.test(c.trim())).length;
    const score = kwHits * 10 + nonEmpty.length;
    if (kwHits >= 2 && score > bestScore) {
      bestScore = score;
      headerIdx = i;
    } else if (headerIdx === -1 && nonEmpty.length >= 3) {
      headerIdx = i;
    }
  }
  if (headerIdx === -1) {
    for (let i = 0; i < Math.min(cleanRows.length, 12); i++) {
      const nonEmpty = cleanRows[i].filter(c => c.length > 0);
      const alphaCount = nonEmpty.filter(c => /[a-zA-Z]{2,}/.test(c)).length;
      if (nonEmpty.length >= 2 && alphaCount >= Math.min(2, nonEmpty.length)) {
        headerIdx = i;
        break;
      }
    }
  }

  // Fallback if no clean header found: use generic columns Col 1..Col N
  if (headerIdx === -1) {
    const maxCols = Math.max(...cleanRows.map(r => r.length), 1);
    const cols = Array.from({ length: maxCols }, (_, idx) => ({
      key: maxCols === 1 ? 'content' : `col_${idx + 1}`,
      label: maxCols === 1 ? 'Extracted Content' : `Column ${idx + 1}`
    }));
    const records = cleanRows.map((r, i) => {
      const obj = { _row_index: i + 1 };
      cols.forEach((col, ci) => { obj[col.key] = r[ci] || ''; });
      return obj;
    });
    return {
      detected_type: 'raw_table',
      columns: cols,
      summary: `Extracted ${records.length} raw content row(s) from ${contextName || 'uploaded file'}.`,
      warnings: ['Unstructured layout detected — showing extracted content rows for exploration and editing.'],
      records
    };
  }

  const rawHeaders = cleanRows[headerIdx];
  const headerLower = rawHeaders.map(h => h.toLowerCase());
  const combinedHint = (headerLower.join(' ') + ' ' + contextName).toLowerCase();

  const findCol = (...patterns) => {
    for (const p of patterns) {
      const idx = headerLower.findIndex(h => (p instanceof RegExp ? p.test(h) : h.includes(p)));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const regIdx = findCol('registration', 'reg no', 'reg_no', 'reg#', 'roll', 'student id', 'student_id');
  const nameIdx = findCol(/^student\s*name$/, /^name$/, 'candidate', 'full name', 'student');
  const fatherIdx = findCol('father', 'guardian', 's/o', 'd/o');
  const codeIdx = findCol('course code', 'course_code', 'subject code', /^code$/);
  const titleIdx = findCol('course title', 'course name', 'subject', /^title$/);
  const dayIdx = findCol(/^day$/, 'weekday');
  const timeIdx = findCol('time', 'slot', 'timing');
  const roomIdx = findCol('room', 'venue', 'hall', 'lab');
  const heldIdx = findCol('held', 'total classes', 'total lectures', 'delivered');
  const presentIdx = findCol('present', 'attended');
  const attPctIdx = findCol('attendance', 'att %', 'percentage');

  const dataRows = cleanRows.slice(headerIdx + 1).filter(r => r.some(c => c.length > 0));

  // 1) Timetable detection
  if (dayIdx !== -1 && (codeIdx !== -1 || titleIdx !== -1) && regIdx === -1) {
    const teacherIdx = findCol('instructor', 'teacher', 'faculty');
    const semIdx = findCol('semester', 'sem');
    const batchIdx = findCol('batch', 'session batch', 'intake');
    const progIdx = findCol('program', 'dept', 'department');
    const bannerJoined = cleanRows.slice(0, headerIdx).flat().join(' ') + ' ' + contextName;
    const bannerBatch = extractBatchFromText(bannerJoined, contextName);
    const semBannerMatch = bannerJoined.match(/Semester\s*[:#-]?\s*([0-9]+)/i);
    const bannerSem = semBannerMatch ? parseInt(semBannerMatch[1], 10) : undefined;
    let bannerProg;
    if (/BS\s*Software\s*Engineering|\bBSSE\b/i.test(bannerJoined)) bannerProg = 'BSSE';
    else if (/BS\s*Artificial\s*Intelligence|\bBSAI\b/i.test(bannerJoined)) bannerProg = 'BSAI';
    else if (/BS\s*Information\s*Technology|\bBSIT\b/i.test(bannerJoined)) bannerProg = 'BSIT';
    else if (/BS\s*Data\s*Science|\bBSDS\b/i.test(bannerJoined)) bannerProg = 'BSDS';
    else if (/\bBSCS\b|Computer\s*Science/i.test(bannerJoined)) bannerProg = 'BSCS';

    const records = dataRows
      .filter(r => r[dayIdx] || r[codeIdx] || r[titleIdx])
      .map((r, i) => {
        const rowBatch = batchIdx !== -1 ? extractBatchKey(r[batchIdx]) : null;
        return {
          _row_index: i + 1,
          day: r[dayIdx] || '',
          time_slot: timeIdx !== -1 ? (r[timeIdx] || '') : '',
          course_code: codeIdx !== -1 ? (r[codeIdx] || '') : '',
          course_name: titleIdx !== -1 ? (r[titleIdx] || '') : '',
          room: roomIdx !== -1 ? (r[roomIdx] || '') : '',
          instructor: teacherIdx !== -1 ? (r[teacherIdx] || '') : '',
          semester: semIdx !== -1 ? (r[semIdx] || '') : (bannerSem ? String(bannerSem) : ''),
          program_code: progIdx !== -1 ? (r[progIdx] || bannerProg || 'BSCS') : (bannerProg || 'BSCS'),
          batch: rowBatch || bannerBatch || undefined
        };
      });
    if (records.length > 0) {
      return {
        detected_type: 'timetable',
        program_code: records[0].program_code || bannerProg,
        semester_number: parseInt(records[0].semester, 10) || bannerSem || undefined,
        batch: records[0].batch || bannerBatch || undefined,
        summary: `Extracted ${records.length} timetable schedule entries.`,
        warnings: [],
        records
      };
    }
  }

  // 2) Registered courses / curriculum sheet
  if (codeIdx !== -1 && titleIdx !== -1 && regIdx === -1 && dayIdx === -1) {
    const chIdx = findCol('credit', 'cr', 'hours');
    const semIdx = findCol('semester', 'sem');
    const progIdx = findCol('program', 'dept', 'department');
    const records = dataRows
      .filter(r => r[codeIdx] || r[titleIdx])
      .map((r, i) => ({
        _row_index: i + 1,
        course_code: r[codeIdx] || '',
        course_name: r[titleIdx] || '',
        credit_hours: chIdx !== -1 ? (parseFloat(r[chIdx]) || 3) : 3,
        semester: semIdx !== -1 ? (parseInt(r[semIdx], 10) || 1) : 1,
        program_code: progIdx !== -1 ? (r[progIdx] || 'BSCS') : 'BSCS'
      }));
    if (records.length > 0) {
      return {
        detected_type: 'registered_courses',
        summary: `Extracted ${records.length} course catalog / curriculum entries.`,
        warnings: [],
        records
      };
    }
  }

  // 3) Attendance table (universal multi-month / percentage / absent-aware parser)
  const attParsed = parseAttendanceFromMatrix(cleanRows, contextName, '', '');
  if (attParsed && Array.isArray(attParsed.records) && attParsed.records.length > 0) {
    return attParsed;
  }

  if ((heldIdx !== -1 || presentIdx !== -1 || /attendance/i.test(combinedHint)) && (regIdx !== -1 || nameIdx !== -1)) {
    const absIdx = findCol('absent', 'missed');
    const attCourseDefault = (contextName.match(/\b([A-Za-z]{2,5}[-]?\d{3}[A-Za-z0-9]?)\b/) || [])[1]?.toUpperCase() || 'OVERALL';
    const records = dataRows
      .filter(r => (regIdx !== -1 && r[regIdx]) || (nameIdx !== -1 && r[nameIdx]))
      .map((r) => {
        const held = heldIdx !== -1 ? (parseFloat(r[heldIdx]) || 0) : 0;
        let present = presentIdx !== -1 && String(r[presentIdx] || '').trim() !== '' ? (parseFloat(r[presentIdx]) || 0) : NaN;
        const absent = absIdx !== -1 && String(r[absIdx] || '').trim() !== '' ? (parseFloat(r[absIdx]) || 0) : NaN;
        let pct = attPctIdx !== -1 ? parseFloat(String(r[attPctIdx] || '').replace('%', '')) : NaN;
        if (isNaN(present) && held > 0 && !isNaN(absent)) present = Math.max(0, held - absent);
        if (isNaN(present) && held > 0 && !isNaN(pct)) present = Math.round((pct / 100) * held);
        if (isNaN(present)) present = 0;
        if (isNaN(pct)) pct = held > 0 ? Math.round((present / held) * 1000) / 10 : 0;
        return {
          registration_no: regIdx !== -1 ? (r[regIdx] || '') : '',
          student_name: nameIdx !== -1 ? (r[nameIdx] || '') : '',
          father_name: fatherIdx !== -1 ? (r[fatherIdx] || '') : '',
          course_code: codeIdx !== -1 ? (r[codeIdx] || attCourseDefault) : attCourseDefault,
          attendance_held: held,
          attendance_present: present,
          attendance_absent: Math.max(0, held - present),
          attendance_percentage: pct,
          total_classes_held: held,
          total_classes_attended: present
        };
      });
    if (records.length > 0) {
      return {
        detected_type: 'attendance',
        summary: `Extracted ${records.length} attendance record(s).`,
        warnings: [],
        records
      };
    }
  }

  // 4) Generic tabular explorer fallback (ALWAYS produces editable rows for ANY table!)
  const usedKeys = new Set();
  const columns = rawHeaders.map((h, idx) => {
    let base = normalizeHeaderKey(h, idx);
    while (usedKeys.has(base)) base = `${base}_${idx + 1}`;
    usedKeys.add(base);
    return { key: base, label: h || `Column ${idx + 1}` };
  });

  const records = dataRows.map((r, i) => {
    const obj = { _row_index: i + 1 };
    columns.forEach((col, ci) => {
      obj[col.key] = r[ci] ?? '';
    });
    return obj;
  });

  if (records.length === 0) return null;

  return {
    detected_type: 'raw_table',
    columns,
    summary: `Extracted ${records.length} structured table rows (${columns.length} columns) for exploration and editing.`,
    warnings: [],
    records
  };
}

/**
 * Scan all sheets of an Excel/CSV workbook when primary parser didn't match or only read sheet 1.
 */
function extractAllSheetsFromWorkbook(filePath, originalName = '') {
  const xlsx = require('xlsx');
  const wb = xlsx.readFile(filePath, { cellDates: true });
  const sheetNames = wb.SheetNames || [];
  const sheetSummaries = [];

  for (const name of sheetNames) {
    const sheet = wb.Sheets[name];
    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const parsed = classifyAndBuildRecordsFromMatrix(rows, `${originalName} [${name}]`);
    sheetSummaries.push({ sheetName: name, rowCount: rows.length, parsed });
  }

  const best = sheetSummaries.find(s => s.parsed && s.parsed.detected_type !== 'raw_table')
    || sheetSummaries.find(s => s.parsed && s.parsed.records.length > 0);

  return {
    sheetNames,
    bestResult: best ? best.parsed : null,
    sheets: sheetSummaries.map(s => ({
      name: s.sheetName,
      rows: s.rowCount,
      type: s.parsed?.detected_type || 'empty',
      recordCount: s.parsed?.records?.length || 0
    }))
  };
}

/**
 * Detect structured rows or generic editable table from raw text (PDF, PPTX, TXT, CSV).
 */
function detectStructuredFromText(fullText, originalName = '', instruction = '') {
  if (!fullText || typeof fullText !== 'string') return null;

  if (/exam\s*hall\s*slip|examination\s*schedule|admit\s*card|roll\s*number\s*slip/i.test(fullText + ' ' + originalName + ' ' + instruction)) {
    const slips = parseExamHallSlipsUniversal(fullText, originalName);
    if (slips && slips.records.length > 0) return slips;
  }

  // Dedicated PDF / space-separated tabular attendance parser
  if (/attendance|hazri|\bheld\b.*\bpresent\b/i.test(fullText + ' ' + originalName + ' ' + instruction)) {
    const pdfAtt = parseAttendanceFromPdfText(fullText, originalName, instruction);
    if (pdfAtt && pdfAtt.records.length > 0) return pdfAtt;
  }

  // Strip sheet banners for CSV-style text
  const cleanedCsvText = fullText
    .replace(/^---\s*SHEET:[^\n]*$/gim, '')
    .replace(/^---\s*(?:Slide|Page)[^\n]*$/gim, '')
    .trim();

  // If text uses quoted CSV cells or multi-line CSV rows, parse RFC-4180 safely first
  const combinedContext = [originalName, instruction].filter(Boolean).join(' ');
  if (/"[^"]*"/.test(cleanedCsvText) && cleanedCsvText.includes(',')) {
    const csvMatrix = parseCsvWithQuotesToMatrix(cleanedCsvText);
    const csvParsed = classifyAndBuildRecordsFromMatrix(csvMatrix, combinedContext);
    if (csvParsed && Array.isArray(csvParsed.records) && csvParsed.records.length > 0) {
      return csvParsed;
    }
  }

  const lines = fullText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0 && !/^[-_=]{3,}$/.test(l) && !/^---\s*(?:SHEET|Slide|Page)/i.test(l));

  if (lines.length === 0) return null;

  const matrix = lines.map(splitRowSmart);
  return classifyAndBuildRecordsFromMatrix(matrix, combinedContext);
}

/**
 * Unified serverless-safe PDF extractor combining pdf2json (coordinate reading order) and pdf-parse (with inline worker).
 */
async function extractPdfSmart(filePath, originalName, pdfModule) {
  const dataBuffer = fs.readFileSync(filePath);
  let pdfParseText = '';
  let pdfParsePages = 0;
  let pdf2JsonRes = { text: '', pageCount: 0, pages: [] };
  const diagnostics = [];

  try {
    pdf2JsonRes = await extractWithPdf2Json(dataBuffer);
  } catch (err) {
    diagnostics.push(`pdf2json error: ${err.message}`);
    console.warn('[PDF] pdf2json extraction notice:', err.message);
  }

  try {
    const pp = await extractWithPdfParse(dataBuffer, pdfModule);
    pdfParseText = pp.text || '';
    pdfParsePages = pp.pageCount || 0;
  } catch (err) {
    diagnostics.push(`pdf-parse error: ${err.message}`);
    console.warn('[PDF] pdf-parse extraction notice:', err.message);
  }

  const cleanLen = (s) => String(s || '').replace(/\s+/g, '').length;
  const p2Len = cleanLen(pdf2JsonRes.text);
  const ppLen = cleanLen(pdfParseText);

  let fullText = '';
  let extractorUsed = 'none';
  if (p2Len >= 20 && (ppLen < 20 || p2Len >= ppLen * 0.8)) {
    // Prefer pdf2json coordinate reading order whenever comparable or richer (fixes detached PDF boxes like Registration No.)
    fullText = pdf2JsonRes.text;
    extractorUsed = 'pdf2json';
  } else if (ppLen >= 20) {
    fullText = pdfParseText;
    extractorUsed = 'pdf-parse';
  }

  if (fullText.trim().length < 20) {
    return {
      text: fullText,
      rawTextPreview: fullText,
      fileType: 'pdf',
      isScanned: true,
      buffer: dataBuffer,
      mimeType: 'application/pdf',
      fileMeta: {
        extractorUsed,
        pageCount: Math.max(pdf2JsonRes.pageCount, pdfParsePages),
        diagnostics
      }
    };
  }

  let structured = null;
  if (/exam\s*hall\s*slip|examination\s*schedule|admit\s*card|hall\s*slip|roll\s*number\s*slip/i.test(fullText + ' ' + originalName)) {
    try {
      structured = parseExamHallSlipsUniversal(fullText, originalName);
    } catch (slipErr) {
      diagnostics.push(`Exam slip parser: ${slipErr.message}`);
    }
  }

  if (!structured) {
    try {
      const generic = detectStructuredFromText(fullText, originalName);
      if (generic && generic.records && generic.records.length > 0 && generic.detected_type !== 'raw_table') {
        structured = generic;
      }
    } catch (e) {}
  }

  return {
    text: fullText,
    rawTextPreview: fullText.slice(0, 50000),
    fileType: 'pdf',
    structuredData: structured,
    isScanned: false,
    fileMeta: {
      extractorUsed,
      pageCount: Math.max(pdf2JsonRes.pageCount, pdfParsePages),
      charCount: fullText.length,
      lineCount: fullText.split(/\r?\n/).filter(Boolean).length,
      diagnostics
    }
  };
}

module.exports = {
  ensurePdfPolyfills,
  extractPdfSmart,
  extractWithPdf2Json,
  parseExamHallSlipsUniversal,
  parseWeeklyGridTimetableFromMatrix,
  parseCsvWithQuotesToMatrix,
  classifyAndBuildRecordsFromMatrix,
  extractAllSheetsFromWorkbook,
  detectStructuredFromText
};
