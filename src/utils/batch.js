/**
 * Batch Normalization & Timetable Isolation Helpers
 * Ensures academic batches (e.g., Batch 2022 vs Batch 2023) remain strictly separated.
 */

/**
 * Normalizes a batch field value (e.g., "2022", "Batch 2022", "Fall-2022")
 * into a canonical batch key such as "2022".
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
  if (!stripped || stripped === 'ALL' || stripped === 'N/A' || stripped === 'TBA') return null;
  return stripped.slice(0, 32);
}

/**
 * Extracts a batch identifier from spreadsheet banners, filenames, or admin instructions.
 * Prioritizes explicit "Batch <YEAR>" patterns so academic session years like "Fall 2026"
 * are never confused with the cohort batch year (e.g., "Batch 2022").
 * @param {...string} texts
 * @returns {string|null}
 */
function extractBatchFromText(...texts) {
  const parts = texts.map(t => String(t || '').trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const combined = parts.join(' ');

  // 1. Explicit "Batch 2022" / "Batch: 2022" / "Batch_2022"
  const explicitMatch = combined.match(/(?:^|[^a-zA-Z0-9])batch[\s:#_-]*(20\d{2})(?=[^0-9]|$)/i);
  if (explicitMatch) return explicitMatch[1];

  // 2. Fall/Spring/Intake cohort tag if not followed by Examination/Session
  for (const part of parts) {
    const cleaned = part
      .replace(/(?:academic\s+)?session[\s:#_-]*20\d{2}(?:\s*[-–]\s*20\d{2})?/gi, '')
      .replace(/(?:academic\s+)?calendar[\s:#_-]*20\d{2}/gi, '');
    const m = cleaned.match(/(?:^|[^a-zA-Z0-9])(?:intake|cohort|fall|spring)[\s:#_-]*(20\d{2})(?=[^0-9]|$)/i);
    if (m) return m[1];
  }

  return null;
}

/**
 * Filters timetable SQL rows strictly to the given student's batch when batch metadata is present.
 * Rows tagged with a different batch are never returned to a student in another batch.
 * @param {Array<object>} rows
 * @param {string|number|null|undefined} studentBatch
 * @returns {Array<object>}
 */
function filterTimetableRowsByStudentBatch(rows, studentBatch) {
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
  filterTimetableRowsByStudentBatch
};
