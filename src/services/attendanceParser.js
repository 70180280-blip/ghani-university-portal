/**
 * Universal Attendance Parser
 *
 * Handles all common university attendance exports across Excel (.xlsx/.xls/.csv),
 * CSV/TSV, and PDF documents:
 * - Multi-sheet workbooks (sheet per course OR sheet per month + summary sheets)
 * - Monthly % & monthly Held/Present breakdown columns (Jan..Dec)
 * - Course-per-column attendance matrices (e.g. CS405 Att %, CS406 Held / Present)
 * - Daily calendar matrices (01-Dec.. with P/A/L)
 * - Standard single-table Held / Present / Absent / Leave / Att % sheets
 * - PDF space-separated tabular reports (including monthly attendance PDFs)
 */

const { extractBatchFromText, extractBatchKey } = require('../utils/batch');

const MONTH_LIST = [
  { num: 1, short: 'Jan', aliases: ['jan', 'january'] },
  { num: 2, short: 'Feb', aliases: ['feb', 'february'] },
  { num: 3, short: 'Mar', aliases: ['mar', 'march'] },
  { num: 4, short: 'Apr', aliases: ['apr', 'april'] },
  { num: 5, short: 'May', aliases: ['may'] },
  { num: 6, short: 'Jun', aliases: ['jun', 'june'] },
  { num: 7, short: 'Jul', aliases: ['jul', 'july'] },
  { num: 8, short: 'Aug', aliases: ['aug', 'august'] },
  { num: 9, short: 'Sep', aliases: ['sep', 'sept', 'september'] },
  { num: 10, short: 'Oct', aliases: ['oct', 'october'] },
  { num: 11, short: 'Nov', aliases: ['nov', 'november'] },
  { num: 12, short: 'Dec', aliases: ['dec', 'december'] }
];

function detectMonthInText(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  for (const m of MONTH_LIST) {
    for (const alias of m.aliases) {
      const re = new RegExp(`(?:^|[^a-zA-Z])${alias}(?:[^a-zA-Z]|$)`, 'i');
      if (re.test(s)) {
        const yrMatch = s.match(/\b(20\d{2})\b/);
        return {
          monthNum: m.num,
          short: m.short,
          year: yrMatch ? parseInt(yrMatch[1], 10) : null
        };
      }
    }
  }
  return null;
}

function detectCourseCodeInText(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  // Explicit "Course: CS405" or "Subject: CC-313"
  const explicit = s.match(/(?:course|subject)\s*(?:code)?\s*[:#-]\s*([A-Za-z]{2,6}[-\s]?\d{2,4}[A-Za-z0-9]*)\b/i);
  if (explicit) return explicit[1].replace(/\s+/g, '').toUpperCase();
  // Standalone course code token (CS405, CC-313L, HUM401, AI401, CS4E2, MGT301)
  const token = s.match(/\b([A-Za-z]{2,5}[-]?\d{3}[A-Za-z0-9]?)\b/);
  if (token) {
    const code = token[1].toUpperCase();
    if (!/^(?:20\d{2}|FALL|SPRING|SEM\d+)$/i.test(code)) return code;
  }
  return null;
}

function detectYearInBanner(text) {
  const s = String(text || '');
  // Prefer explicit academic/calendar year like "March 2026" or "Fall 2026", avoid batch cohort year unless only year
  const monthYr = s.match(/(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|fall|spring|session)[\s,:-]*(20\d{2})\b/i);
  if (monthYr) return parseInt(monthYr[1], 10);
  const withoutBatch = s.replace(/batch[\s:#_-]*20\d{2}/gi, '');
  const anyYr = withoutBatch.match(/\b(20\d{2})\b/);
  return anyYr ? parseInt(anyYr[1], 10) : new Date().getFullYear();
}

function parsePercentageToken(raw, forceRatioToPct = false) {
  const str = String(raw ?? '').trim();
  if (!str) return NaN;
  const hasPct = str.includes('%');
  const num = parseFloat(str.replace(/%/g, '').replace(/,/g, '').trim());
  if (isNaN(num)) return NaN;
  if (!hasPct && forceRatioToPct && num > 0 && num < 1) {
    return Math.round(num * 1000) / 10;
  }
  return Math.round(num * 10) / 10;
}

function parseFractionOrCount(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const frac = str.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?:\s*\(.*\))?$/);
  if (frac) {
    const present = Math.round(parseFloat(frac[1]));
    const held = Math.round(parseFloat(frac[2]));
    return {
      present,
      held,
      percentage: held > 0 ? Math.round((present / held) * 1000) / 10 : 0
    };
  }
  return null;
}

function normalizeHeaderWithGroupRow(headerRow = [], prevRow = []) {
  const len = Math.max(headerRow.length, prevRow.length);
  const carriedGroup = new Array(len).fill('');
  let lastGroup = '';
  // Carry grouped/merged parent header cells across subcolumns
  const prevNonEmptyCount = prevRow.filter(c => String(c || '').trim().length > 0).length;
  const looksLikeGroupRow = prevNonEmptyCount >= 2 && prevRow.some(c => {
    const t = String(c || '').trim();
    return Boolean(detectMonthInText(t) || detectCourseCodeInText(t) || /overall|total|summary/i.test(t));
  });

  if (looksLikeGroupRow) {
    for (let i = 0; i < len; i++) {
      const pVal = String(prevRow[i] || '').trim();
      if (pVal) lastGroup = pVal;
      const hLow = String(headerRow[i] || '').toLowerCase();
      if (/^(?:reg|roll|sr|s\.?no|name|student|father)/i.test(hLow)) {
        carriedGroup[i] = '';
      } else {
        carriedGroup[i] = lastGroup;
      }
    }
  }

  return Array.from({ length: len }, (_, i) => {
    const h = String(headerRow[i] || '').trim();
    const g = carriedGroup[i];
    if (g && h && !h.toLowerCase().includes(g.toLowerCase())) {
      return `${g} ${h}`.trim();
    }
    return h || g || '';
  });
}

function buildMonthKey(year, monthNum) {
  const y = Number(year) || new Date().getFullYear();
  const m = Number(monthNum) || 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

/**
 * Parses a 2D attendance matrix (Excel sheet or parsed CSV matrix).
 * Returns null if the matrix does not represent an attendance table.
 */
function parseAttendanceFromMatrix(rows, contextName = '', sheetName = '', instruction = '') {
  const cleanRows = (rows || [])
    .map(r => (Array.isArray(r) ? r.map(c => String(c ?? '').trim()) : []))
    .filter(r => r.some(c => c.length > 0));

  if (cleanRows.length < 2) return null;

  // Locate header row (0..14)
  let headerIdx = -1;
  let bestScore = -1;
  const attHintRe = /\b(reg|roll|student|name|held|delivered|conducted|lectures|classes|present|attended|absent|leave|att|percentage|overall|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b|%/i;

  for (let i = 0; i < Math.min(cleanRows.length, 15); i++) {
    const nonEmpty = cleanRows[i].filter(Boolean);
    if (nonEmpty.length < 3) continue;
    const hasIdOrName = nonEmpty.some(c => /reg|roll|student\s*id|sap\s*id|\bname\b/i.test(c));
    const hits = nonEmpty.filter(c => attHintRe.test(c)).length;
    const numericDayCount = nonEmpty.filter(c => /^(?:[1-9]|[12]\d|3[01])$/.test(c.trim())).length;
    const hasAttMetrics = numericDayCount >= 5 || nonEmpty.some(c => /held|delivered|conducted|working\s*days|present|attended|absent|attendance|att\s*%|%age|percentage|sep|oct|nov|dec|jan|feb|mar|apr|may|jun|jul|aug|\d{1,2}[-\/]\w+/i.test(c));
    if (hasIdOrName && hasAttMetrics) {
      const score = hits * 10 + numericDayCount * 3 + nonEmpty.length;
      if (score > bestScore) {
        bestScore = score;
        headerIdx = i;
      }
    }
  }

  if (headerIdx === -1) return null;

  const prevRow = headerIdx > 0 ? cleanRows[headerIdx - 1] : [];
  const combinedHeaders = normalizeHeaderWithGroupRow(cleanRows[headerIdx], prevRow);
  const headersLower = combinedHeaders.map(h => h.toLowerCase());

  const bannerText = [
    cleanRows.slice(0, headerIdx).flat().join(' '),
    sheetName,
    contextName,
    instruction
  ].filter(Boolean).join(' ');

  // Avoid stealing marks/results sheets that merely contain incidental text
  const combinedHeaderStr = headersLower.join(' ');
  const looksLikeMarks = /\b(marks|midterm|mid\s*marks|final\s*marks|sgpa|cgpa|grade\s*point)\b/i.test(combinedHeaderStr) &&
    !/\b(present|absent|held|attendance|attended)\b/i.test(combinedHeaderStr);
  if (looksLikeMarks) return null;

  const defaultCourse = detectCourseCodeInText(sheetName)
    || detectCourseCodeInText(cleanRows.slice(0, headerIdx).flat().join(' '))
    || detectCourseCodeInText(contextName)
    || 'OVERALL';
  const bannerYear = detectYearInBanner(bannerText);
  const bannerMonth = detectMonthInText(cleanRows.slice(0, headerIdx).flat().join(' '))
    || detectMonthInText(sheetName)
    || detectMonthInText(contextName);
  const detectedBatch = extractBatchFromText(bannerText, sheetName, contextName, instruction);
  const semMatch = bannerText.match(/semester[\s:#_-]*([0-9]+)/i);
  const detectedSem = semMatch ? (parseInt(semMatch[1], 10) || undefined) : undefined;

  let regCol = -1;
  let nameCol = -1;
  let fatherCol = -1;
  let courseCol = -1;
  let monthCol = -1;
  let heldCol = -1;
  let presentCol = -1;
  let absentCol = -1;
  let leaveCol = -1;
  let pctCol = -1;

  // Groups for monthly columns & multi-course columns & daily columns
  const monthGroups = new Map(); // monthNum -> { monthNum, short, year, heldCol, presentCol, absentCol, pctCol, rawCol }
  const courseGroups = new Map(); // courseCode -> { courseCode, heldCol, presentCol, absentCol, pctCol, rawCol }
  const dailyCols = []; // { colIdx, dateStr, label }

  const hasNumericDayRegister = combinedHeaders.filter(h => /^(?:[1-9]|[12]\d|3[01])$/.test(h.trim())).length >= 5;
  const subHeaderRow = cleanRows[headerIdx + 1] || [];

  combinedHeaders.forEach((h, idx) => {
    const low = h.toLowerCase().trim();
    if (!low) return;

    if (regCol === -1 && (low.includes('reg') || low.includes('roll') || low.includes('sap id') || low === 'id' || low.includes('student id'))) {
      regCol = idx;
      return;
    }
    if (fatherCol === -1 && (low.includes('father') || low.includes('guardian') || low.includes('walid') || low === 's/o' || low === 'd/o')) {
      fatherCol = idx;
      return;
    }
    if (nameCol === -1 && (low.includes('student name') || low === 'name' || low.includes('full name') || low.includes('candidate') || low === 'student')) {
      nameCol = idx;
      return;
    }
    if (courseCol === -1 && (/^course(\s*code)?$/i.test(low) || /^subject(\s*code)?$/i.test(low) || low === 'course_code')) {
      courseCol = idx;
      return;
    }
    if (monthCol === -1 && /^(?:month|term\s*month|period)$/i.test(low)) {
      monthCol = idx;
      return;
    }

    // Bare numbered day-of-month columns (1..31) inside monthly register sheets
    if (hasNumericDayRegister && /^(?:[1-9]|[12]\d|3[01])$/.test(low)) {
      const dayNum = parseInt(low, 10);
      const regYear = (bannerMonth && bannerMonth.year) ? bannerMonth.year : bannerYear;
      const regMonth = bannerMonth ? bannerMonth.monthNum : (new Date().getMonth() + 1);
      const isoDate = `${regYear}-${String(regMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const subCell = String(subHeaderRow[idx] || '').trim();
      const dayName = /^(?:sun|mon|tue|wed|thu|fri|sat)$/i.test(subCell) ? subCell : '';
      dailyCols.push({ colIdx: idx, label: isoDate, dayName });
      return;
    }

    // Daily date column (e.g., "01-Dec", "2026-12-01", "12/01", "Day 1")
    if (/^\d{4}-\d{2}-\d{2}$/.test(low) || /^\d{1,2}[-\/](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{1,2})(?:[-\/]\d{2,4})?$/i.test(low) || /^day\s*\d+$/i.test(low)) {
      dailyCols.push({ colIdx: idx, label: h, dayName: '' });
      return;
    }

    // Course-specific column (e.g., "CS405 %", "CS405 Held", "CS405 Present", "CC-313 Attendance")
    const courseTok = detectCourseCodeInText(h);
    if (courseTok && courseTok !== defaultCourse && /\b(held|present|attended|absent|att|pct|percentage)\b|%/i.test(low)) {
      if (!courseGroups.has(courseTok)) {
        courseGroups.set(courseTok, { courseCode: courseTok, heldCol: -1, presentCol: -1, absentCol: -1, pctCol: -1, rawCol: -1 });
      }
      const cg = courseGroups.get(courseTok);
      if (/held|delivered|conducted|total/i.test(low)) cg.heldCol = idx;
      else if (/present|attended/i.test(low)) cg.presentCol = idx;
      else if (/absent/i.test(low)) cg.absentCol = idx;
      else if (/%|pct|percentage/i.test(low)) cg.pctCol = idx;
      else cg.rawCol = idx;
      return;
    }

    // Month-scoped column (e.g., "Sep", "Sep %", "October", "Nov Held", "Dec Present")
    const monthInfo = detectMonthInText(h);
    if (monthInfo && !/overall|grand\s*total|semester/i.test(low)) {
      if (!monthGroups.has(monthInfo.monthNum)) {
        monthGroups.set(monthInfo.monthNum, {
          monthNum: monthInfo.monthNum,
          short: monthInfo.short,
          year: monthInfo.year || bannerYear,
          heldCol: -1,
          presentCol: -1,
          absentCol: -1,
          pctCol: -1,
          rawCol: -1
        });
      }
      const mg = monthGroups.get(monthInfo.monthNum);
      if (/held|delivered|conducted|lectures|classes|total/i.test(low) && !/%|pct|percentage/i.test(low)) mg.heldCol = idx;
      else if (/present|attended/i.test(low) && !/%|pct|percentage/i.test(low)) mg.presentCol = idx;
      else if (/absent/i.test(low)) mg.absentCol = idx;
      else if (/%|pct|percentage|att/i.test(low)) mg.pctCol = idx;
      else mg.rawCol = idx;
      return;
    }

    // Overall/Summary metric columns
    if (/%|pct|percentage|%age/i.test(low) || /^(?:att|attendance)\s*%$/i.test(low)) {
      if (pctCol === -1 || /overall|total|final|net/i.test(low)) pctCol = idx;
    } else if (/\b(?:held|delivered|conducted|working\s*days|classes\s*held|lectures\s*held|total\s*classes|total\s*lectures|total\s*sessions)\b/i.test(low) || (low === 'total' && !/marks|score/i.test(combinedHeaderStr))) {
      if (heldCol === -1 || /total|overall/i.test(low)) heldCol = idx;
    } else if (/\b(?:present|attended|classes\s*present|lectures\s*present|total\s*present|classes\s*attended)\b|^p$/i.test(low)) {
      if (presentCol === -1 || /total|overall/i.test(low)) presentCol = idx;
    } else if (/\b(?:absent|absents|missed|classes\s*absent)\b|^a$/i.test(low)) {
      if (absentCol === -1 || /total|overall/i.test(low)) absentCol = idx;
    } else if (/\b(?:leave|leaves)\b|^l$/i.test(low)) {
      if (leaveCol === -1) leaveCol = idx;
    }
  });

  const hasAnyAttCol = (
    heldCol !== -1 || presentCol !== -1 || absentCol !== -1 || pctCol !== -1 ||
    monthGroups.size > 0 || courseGroups.size > 0 || dailyCols.length > 0
  );
  if (!hasAnyAttCol || (regCol === -1 && nameCol === -1)) {
    return null;
  }

  const dataRows = cleanRows.slice(headerIdx + 1);
  const records = [];

  for (const r of dataRows) {
    const regVal = regCol !== -1 ? String(r[regCol] || '').trim() : '';
    const nameVal = nameCol !== -1 ? String(r[nameCol] || '').trim() : '';
    const fatherVal = fatherCol !== -1 ? String(r[fatherCol] || '').trim() : '';
    const joinedRow = r.join(' ').trim();

    if (!regVal && !nameVal) continue;
    if (/^(?:total|average|mean|min|max|summary|daily\s+present|daily\s+absent|daily\s+attendance|note:|generated\s+by|page\s+\d+|prepared\s+by)/i.test(regVal || nameVal || joinedRow)) {
      continue;
    }
    if (dailyCols.length >= 3 && /^(?:sun|mon|tue|wed|thu|fri|sat)$/i.test(String(r[dailyCols[0].colIdx] || '').trim())) {
      continue;
    }

    const rowCourse = (courseCol !== -1 && r[courseCol] ? detectCourseCodeInText(r[courseCol]) || String(r[courseCol]).trim().toUpperCase() : '') || defaultCourse;

    // Case A: Course-per-column matrix -> emit one record per course
    if (courseGroups.size >= 2) {
      for (const cg of courseGroups.values()) {
        let held = cg.heldCol !== -1 ? (parseFloat(r[cg.heldCol]) || 0) : 0;
        let present = cg.presentCol !== -1 ? (parseFloat(r[cg.presentCol]) || 0) : NaN;
        const absent = cg.absentCol !== -1 ? (parseFloat(r[cg.absentCol]) || 0) : NaN;
        let pct = cg.pctCol !== -1 ? parsePercentageToken(r[cg.pctCol], true) : NaN;
        if (cg.rawCol !== -1 && r[cg.rawCol]) {
          const frac = parseFractionOrCount(r[cg.rawCol]);
          if (frac) {
            held = frac.held;
            present = frac.present;
            pct = frac.percentage;
          } else if (isNaN(pct)) {
            pct = parsePercentageToken(r[cg.rawCol], true);
          }
        }
        if (isNaN(present) && !isNaN(absent) && held > 0) present = Math.max(0, held - absent);
        if (isNaN(present) && !isNaN(pct)) {
          if (held <= 0) held = 28;
          present = Math.round((pct / 100) * held);
        }
        if (held <= 0 && !isNaN(present) && present > 0) held = Math.max(present, 28);
        if (held <= 0 && isNaN(pct) && isNaN(present)) continue;
        if (isNaN(present)) present = 0;
        if (isNaN(pct)) pct = held > 0 ? Math.round((present / held) * 1000) / 10 : 0;
        records.push({
          registration_no: regVal,
          student_name: nameVal,
          father_name: fatherVal,
          course_code: cg.courseCode,
          batch: detectedBatch || undefined,
          semester_number: detectedSem,
          attendance_held: Math.round(held),
          attendance_present: Math.round(present),
          attendance_absent: Math.max(0, Math.round(held) - Math.round(present)),
          attendance_percentage: pct,
          percentage: pct
        });
      }
      continue;
    }

    // Case B: Daily attendance P/A/L columns (ignoring '-' weekend/holidays)
    if (dailyCols.length >= 3) {
      let held = 0;
      let present = 0;
      let absent = 0;
      let leave = 0;
      const dailyRecords = [];
      for (const dc of dailyCols) {
        const mark = String(r[dc.colIdx] || '').trim().toUpperCase();
        if (!mark || mark === '-' || mark === '--' || mark === 'H' || mark === 'HOLIDAY') continue;
        if (/^(?:P|1|PRESENT|✓)$/.test(mark)) {
          held++; present++;
          dailyRecords.push({ label: dc.label, dayName: dc.dayName || '', status: 'present' });
        } else if (/^(?:A|0|ABSENT|X)$/.test(mark)) {
          held++; absent++;
          dailyRecords.push({ label: dc.label, dayName: dc.dayName || '', status: 'absent' });
        } else if (/^(?:L|LEAVE)$/.test(mark)) {
          held++; leave++;
          dailyRecords.push({ label: dc.label, dayName: dc.dayName || '', status: 'leave' });
        }
      }
      const pct = held > 0 ? Math.round((present / held) * 1000) / 10 : 0;
      if (held > 0) {
        const regYear = (bannerMonth && bannerMonth.year) ? bannerMonth.year : bannerYear;
        const regMonth = bannerMonth ? bannerMonth.monthNum : (new Date().getMonth() + 1);
        const mk = buildMonthKey(regYear, regMonth);
        const mShort = (MONTH_LIST.find(m => m.num === regMonth) || {}).short || String(regMonth);
        records.push({
          registration_no: regVal,
          student_name: nameVal,
          father_name: fatherVal,
          course_code: rowCourse,
          batch: detectedBatch || undefined,
          semester_number: detectedSem,
          month_key: mk,
          attendance_held: held,
          attendance_present: present,
          attendance_absent: absent,
          attendance_leave: leave,
          attendance_percentage: pct,
          percentage: pct,
          monthly_breakdown: [{
            month: mShort,
            monthNum: regMonth,
            year: regYear,
            monthKey: mk,
            held,
            present,
            absent,
            percentage: pct
          }],
          daily_records: dailyRecords
        });
        continue;
      }
    }

    // Case C: Single/Multi-month columns + Overall totals
    let held = heldCol !== -1 ? (parseFloat(String(r[heldCol] || '').replace(/[^0-9.]/g, '')) || 0) : 0;
    let present = presentCol !== -1 && String(r[presentCol] || '').trim() !== ''
      ? parseFloat(String(r[presentCol] || '').replace(/[^0-9.]/g, ''))
      : NaN;
    const absent = absentCol !== -1 && String(r[absentCol] || '').trim() !== ''
      ? parseFloat(String(r[absentCol] || '').replace(/[^0-9.]/g, ''))
      : NaN;
    const leave = leaveCol !== -1 && String(r[leaveCol] || '').trim() !== ''
      ? parseFloat(String(r[leaveCol] || '').replace(/[^0-9.]/g, ''))
      : 0;
    let pct = pctCol !== -1 ? parsePercentageToken(r[pctCol], true) : NaN;

    const monthlyBreakdown = [];
    for (const mg of Array.from(monthGroups.values()).sort((a, b) => a.monthNum - b.monthNum)) {
      let mHeld = mg.heldCol !== -1 ? (parseFloat(r[mg.heldCol]) || 0) : 0;
      let mPres = mg.presentCol !== -1 && String(r[mg.presentCol] || '').trim() !== '' ? parseFloat(r[mg.presentCol]) : NaN;
      const mAbs = mg.absentCol !== -1 && String(r[mg.absentCol] || '').trim() !== '' ? parseFloat(r[mg.absentCol]) : NaN;
      let mPct = mg.pctCol !== -1 ? parsePercentageToken(r[mg.pctCol], true) : NaN;

      if (mg.rawCol !== -1 && String(r[mg.rawCol] || '').trim() !== '') {
        const rawCell = String(r[mg.rawCol]).trim();
        const frac = parseFractionOrCount(rawCell);
        if (frac) {
          mHeld = frac.held;
          mPres = frac.present;
          mPct = frac.percentage;
        } else if (isNaN(mPct)) {
          mPct = parsePercentageToken(rawCell, true);
        }
      }

      if (mHeld > 0 && isNaN(mPres) && !isNaN(mAbs)) mPres = Math.max(0, mHeld - mAbs);
      if (mHeld > 0 && isNaN(mPres) && !isNaN(mPct)) mPres = Math.round((mPct / 100) * mHeld);
      if (mHeld > 0 && isNaN(mPct) && !isNaN(mPres)) mPct = Math.round((mPres / mHeld) * 1000) / 10;

      if (mHeld > 0 || !isNaN(mPres) || !isNaN(mPct)) {
        monthlyBreakdown.push({
          month: mg.short,
          monthNum: mg.monthNum,
          year: mg.year || bannerYear,
          monthKey: buildMonthKey(mg.year || bannerYear, mg.monthNum),
          held: mHeld > 0 ? Math.round(mHeld) : null,
          present: !isNaN(mPres) ? Math.round(mPres) : null,
          absent: mHeld > 0 && !isNaN(mPres) ? Math.max(0, Math.round(mHeld) - Math.round(mPres)) : (!isNaN(mAbs) ? Math.round(mAbs) : null),
          percentage: !isNaN(mPct) ? mPct : (mHeld > 0 && !isNaN(mPres) ? Math.round((mPres / mHeld) * 1000) / 10 : 0)
        });
      }
    }

    // If overall counts missing but monthly counts exist, aggregate from monthly breakdown
    if (monthlyBreakdown.length > 0) {
      const mWithHeld = monthlyBreakdown.filter(m => m.held && m.held > 0);
      if (held <= 0 && mWithHeld.length > 0) {
        held = mWithHeld.reduce((s, m) => s + m.held, 0);
      }
      if (isNaN(present) && mWithHeld.length > 0 && mWithHeld.every(m => m.present !== null)) {
        present = mWithHeld.reduce((s, m) => s + m.present, 0);
      }
      if (isNaN(pct)) {
        if (held > 0 && !isNaN(present)) {
          pct = Math.round((present / held) * 1000) / 10;
        } else {
          const avg = monthlyBreakdown.reduce((s, m) => s + (m.percentage || 0), 0) / monthlyBreakdown.length;
          pct = Math.round(avg * 10) / 10;
        }
      }
      // Backfill held/present on percentage-only monthly columns so DB charts & percentages stay exact!
      const perMonthDefault = held > 0
        ? Math.max(4, Math.floor(held / monthlyBreakdown.length))
        : 20;
      let allocSum = 0;
      let presSum = 0;
      monthlyBreakdown.forEach((m, idx) => {
        if (!m.held || m.held <= 0) {
          const isLast = idx === monthlyBreakdown.length - 1;
          m.held = (held > 0 && isLast) ? Math.max(1, Math.round(held) - allocSum) : perMonthDefault;
        }
        if (m.present === null || isNaN(m.present)) {
          m.present = Math.max(0, Math.min(m.held, Math.round((m.percentage / 100) * m.held)));
        }
        m.absent = Math.max(0, m.held - m.present);
        allocSum += m.held;
        presSum += m.present;
      });
      if (held <= 0) held = allocSum;
      if (isNaN(present)) present = presSum;
    }

    // Standard single-row resolutions (when held/absent/pct provided cleanly)
    if (isNaN(present) && held > 0 && !isNaN(absent)) {
      present = Math.max(0, held - absent - leave);
    }
    if (held <= 0 && !isNaN(present) && !isNaN(absent)) {
      held = present + absent + leave;
    }
    if (isNaN(present) && held > 0 && !isNaN(pct)) {
      present = Math.max(0, Math.min(held, Math.round((pct / 100) * held)));
    }
    if (held <= 0 && !isNaN(pct)) {
      held = 28;
      present = Math.max(0, Math.min(held, Math.round((pct / 100) * held)));
    }
    if (held <= 0 && !isNaN(present) && present > 0) {
      held = Math.max(present, 28);
    }

    // If still no numeric attendance fields were found for this row, skip fake zeros
    if (held <= 0 && isNaN(present) && isNaN(pct)) continue;
    if (isNaN(present)) present = 0;
    held = Math.round(held);
    present = Math.max(0, Math.min(held, Math.round(present)));
    const finalAbsent = !isNaN(absent) ? Math.round(absent) : Math.max(0, held - present - Math.round(leave));
    if (isNaN(pct)) pct = held > 0 ? Math.round((present / held) * 1000) / 10 : 0;

    // Row-level month column if one row per month
    let rowMonthKey = bannerMonth ? buildMonthKey(bannerMonth.year || bannerYear, bannerMonth.monthNum) : undefined;
    if (monthCol !== -1 && r[monthCol]) {
      const rm = detectMonthInText(r[monthCol]);
      if (rm) {
        const mk = buildMonthKey(rm.year || bannerYear, rm.monthNum);
        rowMonthKey = mk;
        if (monthlyBreakdown.length === 0) {
          monthlyBreakdown.push({
            month: rm.short,
            monthNum: rm.monthNum,
            year: rm.year || bannerYear,
            monthKey: mk,
            held,
            present,
            absent: finalAbsent,
            percentage: pct
          });
        }
      }
    }

    records.push({
      registration_no: regVal,
      student_name: nameVal,
      father_name: fatherVal,
      course_code: rowCourse,
      batch: detectedBatch || undefined,
      semester_number: detectedSem,
      month_key: rowMonthKey,
      attendance_held: held,
      attendance_present: present,
      attendance_absent: finalAbsent,
      attendance_leave: Math.round(leave),
      attendance_percentage: pct,
      percentage: pct,
      ...(monthlyBreakdown.length > 0 ? { monthly_breakdown: monthlyBreakdown } : {})
    });
  }

  if (records.length === 0) return null;

  return {
    detected_type: 'attendance',
    course_code: defaultCourse,
    semester_number: detectedSem,
    batch: detectedBatch || undefined,
    summary: `Extracted ${records.length} attendance record(s) from ${sheetName || contextName || 'uploaded file'}${detectedBatch ? ` (Batch ${detectedBatch})` : ''}.`,
    warnings: [],
    records
  };
}

/**
 * Aggregates records across multiple sheets of a single Excel workbook.
 * Supports course-per-sheet workbooks AND month-per-sheet workbooks!
 */
function parseAttendanceWorkbook(wb, originalName = '', instruction = '') {
  if (!wb || !Array.isArray(wb.SheetNames) || wb.SheetNames.length === 0) return null;
  const xlsx = require('xlsx');

  const sheetParsedList = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    // raw: false renders Excel formatted percentages ("85.7%") & dates accurately!
    const rows = xlsx.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    const parsed = parseAttendanceFromMatrix(rows, originalName, sheetName, instruction);
    if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
      sheetParsedList.push({ sheetName, parsed });
    }
  }

  if (sheetParsedList.length === 0) return null;
  if (sheetParsedList.length === 1) return sheetParsedList[0].parsed;

  // Distinguish detailed course/month sheets vs summary sheets
  const detailedSheets = sheetParsedList.filter(s => !/^(?:summary|overview|overall)$/i.test(s.sheetName.trim()));
  const activeSheets = detailedSheets.length > 0 ? detailedSheets : sheetParsedList;

  // Merge records keyed by (regNo/name + courseCode) so month-per-sheet files combine cleanly into monthly_breakdown!
  const mergedMap = new Map();
  const order = [];
  let topBatch = null;
  let topSem = null;

  for (const { parsed } of activeSheets) {
    if (!topBatch && parsed.batch) topBatch = parsed.batch;
    if (!topSem && parsed.semester_number) topSem = parsed.semester_number;

    for (const rec of parsed.records) {
      const idKey = (rec.registration_no || rec.student_name || '').toUpperCase().trim();
      const courseKey = (rec.course_code || 'OVERALL').toUpperCase().trim();
      const mapKey = `${idKey}:::${courseKey}`;

      if (!mergedMap.has(mapKey)) {
        const clone = {
          ...rec,
          monthly_breakdown: Array.isArray(rec.monthly_breakdown) ? [...rec.monthly_breakdown] : []
        };
        if (clone.monthly_breakdown.length === 0 && rec.month_key) {
          const [yStr, mStr] = rec.month_key.split('-');
          const mObj = MONTH_LIST.find(x => x.num === parseInt(mStr, 10));
          clone.monthly_breakdown.push({
            month: mObj ? mObj.short : mStr,
            monthNum: parseInt(mStr, 10),
            year: parseInt(yStr, 10),
            monthKey: rec.month_key,
            held: rec.attendance_held,
            present: rec.attendance_present,
            absent: rec.attendance_absent,
            percentage: rec.attendance_percentage
          });
        }
        mergedMap.set(mapKey, clone);
        order.push(mapKey);
      } else {
        const existing = mergedMap.get(mapKey);
        const addMonths = Array.isArray(rec.monthly_breakdown) && rec.monthly_breakdown.length > 0
          ? rec.monthly_breakdown
          : (rec.month_key ? [{
              month: (MONTH_LIST.find(x => x.num === parseInt(rec.month_key.split('-')[1], 10)) || {}).short || rec.month_key,
              monthNum: parseInt(rec.month_key.split('-')[1], 10),
              year: parseInt(rec.month_key.split('-')[0], 10),
              monthKey: rec.month_key,
              held: rec.attendance_held,
              present: rec.attendance_present,
              absent: rec.attendance_absent,
              percentage: rec.attendance_percentage
            }] : []);

        for (const am of addMonths) {
          if (!existing.monthly_breakdown.some(em => em.monthKey === am.monthKey)) {
            existing.monthly_breakdown.push(am);
          }
        }
        existing.attendance_held += rec.attendance_held;
        existing.attendance_present += rec.attendance_present;
        existing.attendance_absent = Math.max(0, existing.attendance_held - existing.attendance_present - (existing.attendance_leave || 0));
        existing.attendance_percentage = existing.attendance_held > 0
          ? Math.round((existing.attendance_present / existing.attendance_held) * 1000) / 10
          : 0;
        existing.percentage = existing.attendance_percentage;
      }
    }
  }

  const finalRecords = order.map(k => {
    const item = mergedMap.get(k);
    if (!item.monthly_breakdown || item.monthly_breakdown.length === 0) {
      delete item.monthly_breakdown;
    } else {
      item.monthly_breakdown.sort((a, b) => String(a.monthKey).localeCompare(String(b.monthKey)));
    }
    return item;
  });

  return {
    detected_type: 'attendance',
    course_code: finalRecords[0]?.course_code || 'OVERALL',
    semester_number: topSem || undefined,
    batch: topBatch || extractBatchFromText(originalName, instruction) || undefined,
    summary: `Extracted ${finalRecords.length} attendance record(s) across ${activeSheets.length} sheet(s)${topBatch ? ` (Batch ${topBatch})` : ''}.`,
    warnings: [],
    records: finalRecords
  };
}

/**
 * Parses space-separated PDF or plain-text monthly/summary attendance reports
 * cleanly without column shifting or capturing footer disclaimers.
 */
function parseAttendanceFromPdfText(text, originalName = '', instruction = '') {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const fullTextJoined = lines.join('\n');
  if (!/\b(attendance|present|absent|held|attended|hazri)\b/i.test(`${fullTextJoined} ${originalName} ${instruction}`)) {
    return null;
  }

  const headerIdx = lines.findIndex(l => /\b(reg|roll)\b/i.test(l) && /\b(name|student)\b/i.test(l) && /\b(held|present|absent|att|%)\b/i.test(l));
  if (headerIdx === -1) return null;

  const headerBanner = lines.slice(0, headerIdx + 1).join(' ');
  const courseCode = detectCourseCodeInText(headerBanner) || detectCourseCodeInText(originalName) || 'OVERALL';
  const bannerMonth = detectMonthInText(headerBanner) || detectMonthInText(originalName);
  const bannerYear = detectYearInBanner(headerBanner);
  const detectedBatch = extractBatchFromText(headerBanner, originalName, instruction);

  const hLow = lines[headerIdx].toLowerCase();
  const hasHeld = /held|delivered|conducted|total\s*classes/i.test(hLow);
  const hasPres = /present|attended/i.test(hLow);
  const hasAbsent = /absent/i.test(hLow);

  const records = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:generated\s+by|page\s+\d+|total\b|average\b|prepared\s+by|verified\s+by|controller\s+of|note:)/i.test(line)) {
      continue;
    }

    // Match registration/roll prefix (GTIU-2022-CS-101, 418414, BSCS-22-01)
    const regMatch = line.match(/^(GTIU-[0-9]{4}-[A-Z]{2,5}-[0-9]+|[A-Za-z]{2,6}-[0-9]{2,4}(?:-[A-Za-z0-9]+)+|\d{4,10})\s+(.+)$/i);
    if (!regMatch) continue;

    const regNo = regMatch[1].trim().toUpperCase();
    let remainder = regMatch[2]
      .replace(/\((?:ALERT|AT\s*RISK|WARNING|DEBARRED|OK|SHORT)\)/gi, '')
      .replace(/\b(?:AT\s*RISK|DEBARRED)\b/gi, '')
      .trim();

    // Peel numeric/percentage tokens from the end of the line
    const tailMatch = remainder.match(/^(.*?)(\s+\d+(?:\.\d+)?%?(?:\s+\d+(?:\.\d+)?%?)*)$/);
    if (!tailMatch) continue;

    const namesStr = tailMatch[1].trim();
    const nums = tailMatch[2].trim().split(/\s+/).map(tok => parsePercentageToken(tok, false)).filter(n => !isNaN(n));
    if (nums.length === 0) continue;

    // Split student name & father name heuristically if separated by >=2 spaces or word count >=4
    let studentName = namesStr;
    let fatherName = '';
    const multiSpace = namesStr.split(/\s{2,}/);
    if (multiSpace.length >= 2) {
      studentName = multiSpace[0].trim();
      fatherName = multiSpace[1].trim();
    } else {
      const words = namesStr.split(/\s+/);
      if (words.length >= 4) {
        const mid = Math.ceil(words.length / 2);
        studentName = words.slice(0, mid).join(' ');
        fatherName = words.slice(mid).join(' ');
      }
    }

    let held = 0;
    let present = 0;
    let absent = 0;
    let pct = 0;

    if (nums.length >= 3 && hasHeld && hasPres) {
      held = Math.round(nums[0]);
      present = Math.round(nums[1]);
      pct = nums[2];
      absent = Math.max(0, held - present);
    } else if (nums.length === 2) {
      if (hasHeld && hasPres) {
        held = Math.round(nums[0]);
        present = Math.round(nums[1]);
        absent = Math.max(0, held - present);
        pct = held > 0 ? Math.round((present / held) * 1000) / 10 : 0;
      } else if (hasHeld && hasAbsent) {
        held = Math.round(nums[0]);
        absent = Math.round(nums[1]);
        present = Math.max(0, held - absent);
        pct = held > 0 ? Math.round((present / held) * 1000) / 10 : 0;
      } else {
        held = Math.round(nums[0]);
        pct = nums[1];
        present = held > 0 ? Math.round((pct / 100) * held) : 0;
        absent = Math.max(0, held - present);
      }
    } else if (nums.length === 1) {
      pct = nums[0];
      held = 28;
      present = Math.round((pct / 100) * held);
      absent = Math.max(0, held - present);
    }

    const regBatchMatch = regNo.match(/^GTIU-(20\d{2})-/i);
    const monthKey = bannerMonth ? buildMonthKey(bannerMonth.year || bannerYear, bannerMonth.monthNum) : undefined;
    records.push({
      registration_no: regNo,
      student_name: studentName,
      father_name: fatherName,
      course_code: courseCode,
      batch: detectedBatch || (regBatchMatch ? regBatchMatch[1] : undefined),
      month_key: monthKey,
      attendance_held: held,
      attendance_present: present,
      attendance_absent: absent,
      attendance_percentage: pct,
      percentage: pct
    });
  }

  if (records.length === 0) return null;

  return {
    detected_type: 'attendance',
    course_code: courseCode,
    batch: detectedBatch || undefined,
    summary: `Extracted ${records.length} attendance record(s) for ${courseCode}${bannerMonth ? ` (${bannerMonth.short} ${bannerMonth.year || bannerYear})` : ''}.`,
    warnings: [],
    records
  };
}

module.exports = {
  parseAttendanceFromMatrix,
  parseAttendanceWorkbook,
  parseAttendanceFromPdfText,
  detectMonthInText,
  detectCourseCodeInText
};
