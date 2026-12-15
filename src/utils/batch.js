/**
 * Batch Normalization & Cohort Isolation Helpers
 * Ensures academic batches (e.g., Batch 2022, 2023, 2024, 2025, 2026) remain strictly separated
 * across uploads, rosters, timetables, exam hall slips, and portal views.
 */

/**
 * Normalizes a batch field value (e.g., "2022", "Batch 2022", "Fall-2024")
 * into a canonical batch key such as "2022" or "2024".
 * @param {string|number|null|undefined} val
 * @returns {string|null}
 */
function extractBatchKey(val) {
  const s = String(val ?? '').trim();
  if (!s) return null;

  const explicitBatchMatch = s.match(/(?:^|[^a-zA-Z0-9])batch[\s:#_-]*(20\d{2})(?=[^0-9]|$)/i);
  if (explicitBatchMatch) return explicitBatchMatch[1];

  const yearMatch = s.match(/(?:^|[^0-9])(20\d{2})(?=[^0-9]|$)/);
  if (yearMatch) return yearMatch[1];

  const stripped = s.replace(/^batch\s*[:#_-]*\s*/i, '').trim().toUpperCase();
  if (!stripped || stripped === 'ALL' || stripped === 'ANY' || stripped === 'N/A' || stripped === 'TBA') return null;
  return stripped.slice(0, 32);
}

/**
 * Extracts a batch identifier from spreadsheet banners, filenames, or admin instructions.
 * Prioritizes explicit batch patterns ("Batch 2024", "2024 batch", "2024 walo") so academic
 * session years like "Fall 2026" are never confused with the student cohort batch year.
 * @param {...string} texts
 * @returns {string|null}
 */
function extractBatchFromText(...texts) {
  const parts = texts.map(t => String(t || '').trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const combined = parts.join(' ');

  // 1. Explicit "Batch 2024" / "Batch: 2024" / "Batch_2024"
  const explicitMatch = combined.match(/(?:^|[^a-zA-Z0-9])batch[\s:#_-]*(20\d{2})(?=[^0-9]|$)/i);
  if (explicitMatch) return explicitMatch[1];

  // 2. Suffix form: "2024 batch" / "2024 walo" / "2024 cohort" / "2024 students" / "2024 intake"
  const suffixMatch = combined.match(/(?:^|[^0-9])(20\d{2})[\s:#_-]*(?:batch|walo|walon|cohort|students?|intake)(?=[^a-zA-Z0-9]|$)/i);
  if (suffixMatch) return suffixMatch[1];

  // 3. Fall/Spring/Intake cohort tag if not an Academic Session or Calendar banner
  for (const part of parts) {
    const cleaned = part
      .replace(/(?:academic\s+)?session[\s:#_-]*20\d{2}(?:\s*[-–]\s*20\d{2})?/gi, '')
      .replace(/(?:academic\s+)?calendar[\s:#_-]*20\d{2}/gi, '')
      .replace(/(?:end|mid)\s*semester\s*exam(?:ination)?[\s:#_-]*20\d{2}/gi, '');
    const m = cleaned.match(/(?:^|[^a-zA-Z0-9])(?:intake|cohort|fall|spring)[\s:#_-]*(20\d{2})(?=[^0-9]|$)/i);
    if (m) return m[1];
  }

  return null;
}

/**
 * Extracts a target batch specifically from an Admin instruction note
 * (e.g. "ya 2024 walo ka data hai" or simply "2024 Semester 1").
 * @param {string} instruction
 * @returns {string|null}
 */
function extractBatchFromInstruction(instruction) {
  const raw = String(instruction || '').trim();
  if (!raw) return null;
  const strictMatch = extractBatchFromText(raw);
  if (strictMatch) return strictMatch;

  // Fallback for concise admin notes like "2025 semester 1" or "only 2024"
  const cleaned = raw
    .replace(/(?:academic\s+)?session[\s:#_-]*20\d{2}(?:\s*[-–]\s*20\d{2})?/gi, '')
    .replace(/(?:academic\s+)?calendar[\s:#_-]*20\d{2}/gi, '');
  const yr = cleaned.match(/(?:^|[^0-9])(20\d{2})(?=[^0-9]|$)/);
  return yr ? yr[1] : null;
}

/**
 * Filters cohort-scoped SQL rows (timetables, exam hall slips, exam schedules) strictly
 * to the logged-in student's batch when batch metadata is present on a row.
 * @param {Array<object>} rows
 * @param {string|number|null|undefined} studentBatch
 * @returns {Array<object>}
 */
function filterRowsByStudentBatch(rows, studentBatch) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const studentKey = extractBatchKey(studentBatch);
  if (!studentKey) return rows;

  return rows.filter(row => {
    const rowKey = extractBatchKey(row && row.batch);
    if (!rowKey) return true;
    return rowKey === studentKey;
  });
}

module.exports = {
  extractBatchKey,
  extractBatchFromText,
  extractBatchFromInstruction,
  filterRowsByStudentBatch,
  filterTimetableRowsByStudentBatch: filterRowsByStudentBatch
};
