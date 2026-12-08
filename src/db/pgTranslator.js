/**
 * Translates MySQL-style parameterized queries used in controllers into
 * PostgreSQL-compatible SQL (sequential $1..$n placeholders, ON CONFLICT
 * upserts, and RETURNING id for insertId parity).
 */

const CONFLICT_TARGETS = {
  programs: '(code)',
  courses: '(code)',
  students: '(registration_no)',
  exam_hall_slips: '(registration_no, semester_number)',
  results: '(student_id, course_code, semester_number)',
  semesters: '(student_id, semester_number)',
  ai_cache: '(cache_key)',
  admins: '(username)',
  teachers: '(teacher_id)'
};

const TABLES_WITHOUT_ID = new Set(['programs', 'courses']);

/**
 * Replaces MySQL `?` placeholders outside single-quoted string literals with `$1, $2, ...`.
 */
function replacePlaceholdersOutsideQuotes(sql) {
  let index = 0;
  return sql.replace(/'(?:''|\\'|[^'])*'|(\?)/g, (match, qMark) => {
    if (qMark) {
      index += 1;
      return `$${index}`;
    }
    return match;
  });
}

/**
 * Rewrites MySQL `ON DUPLICATE KEY UPDATE` (and optional `AS alias`) to Postgres `ON CONFLICT`.
 */
function translateUpsert(sql) {
  const dupMatch = sql.match(/^([\s\S]*?)\bON\s+DUPLICATE\s+KEY\s+UPDATE\s+([\s\S]+)$/i);
  if (!dupMatch) return sql;

  let head = dupMatch[1].trim();
  let updateClause = dupMatch[2].trim().replace(/;+\s*$/, '');

  const tableMatch = head.match(/^\s*INSERT(?:\s+IGNORE)?\s+INTO\s+(\w+)/i);
  if (!tableMatch) return sql;
  const tableName = tableMatch[1].toLowerCase();
  const conflictTarget = CONFLICT_TARGETS[tableName];
  if (!conflictTarget) return sql;

  // Strip optional MySQL 8 row alias: `VALUES (...) AS alias`
  let rowAlias = null;
  const aliasMatch = head.match(/\bAS\s+(\w+)\s*$/i);
  if (aliasMatch) {
    rowAlias = aliasMatch[1];
    head = head.slice(0, aliasMatch.index).trim();
  }

  head = head.replace(/^\s*INSERT\s+IGNORE\s+INTO\b/i, 'INSERT INTO');

  // VALUES(col) -> EXCLUDED.col
  updateClause = updateClause.replace(/\bVALUES\(\s*(\w+)\s*\)/gi, 'EXCLUDED.$1');

  // alias.col -> EXCLUDED.col
  if (rowAlias) {
    const aliasRe = new RegExp(`\\b${rowAlias}\\.(\\w+)`, 'gi');
    updateClause = updateClause.replace(aliasRe, 'EXCLUDED.$1');
  }

  // MySQL IF(cond, thenExpr, elseExpr) -> CASE WHEN cond THEN thenExpr ELSE elseExpr END
  updateClause = updateClause.replace(
    /\bIF\s*\(\s*([^,()]+(?:\([^()]*\)[^,()]*)?)\s*,\s*([^,()]+(?:\([^()]*\)[^,()]*)?)\s*,\s*([^()]+(?:\([^()]*\)[^()]*)?)\s*\)/gi,
    'CASE WHEN $1 THEN $2 ELSE $3 END'
  );

  // Qualify common ambiguous fallback column references on RHS
  updateClause = updateClause.replace(
    /COALESCE\(\s*EXCLUDED\.(\w+)\s*,\s*(\w+)\s*\)/gi,
    (_, col, fallbackCol) => (
      fallbackCol.includes('.')
        ? `COALESCE(EXCLUDED.${col}, ${fallbackCol})`
        : `COALESCE(EXCLUDED.${col}, ${tableName}.${fallbackCol})`
    )
  );

  // Handle self no-op updates like `code = code`
  updateClause = updateClause.replace(
    /(^|,)\s*(\w+)\s*=\s*\2\s*(?=,|$)/gi,
    (_, sep, col) => `${sep} ${col} = EXCLUDED.${col}`
  );

  return `${head} ON CONFLICT ${conflictTarget} DO UPDATE SET ${updateClause}`;
}

/**
 * Picks the first valid direct PostgreSQL URL injected by Vercel Storage integrations.
 */
function resolvePostgresUrl(env = process.env) {
  const candidates = [
    env.POSTGRES_URL,
    env.DATABASE_URL,
    env.POSTGRES_URL_NON_POOLING,
    env.DATABASE_URL_UNPOOLED,
    env.POSTGRES_PRISMA_URL,
    env.PRISMA_DATABASE_URL,
    env.STORAGE_URL,
    env.STORAGE_POSTGRES_URL
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (/^postgres(?:ql)?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Translates a MySQL-style query string into PostgreSQL syntax and flags command type.
 */
function translateSqlForPostgres(rawSql) {
  const trimmed = String(rawSql || '').trim().replace(/;+\s*$/, '');
  if (!trimmed) {
    return { sql: '', isNoOp: true, command: 'NOOP' };
  }

  if (/^SET\s+FOREIGN_KEY_CHECKS\s*=/i.test(trimmed)) {
    return { sql: '', isNoOp: true, command: 'SET' };
  }

  let sql = trimmed;

  // Handle INSERT IGNORE INTO without ON DUPLICATE KEY UPDATE
  const isInsertIgnore = /^\s*INSERT\s+IGNORE\s+INTO\s+(\w+)/i.test(sql)
    && !/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i.test(sql);
  let insertIgnoreTable = null;
  if (isInsertIgnore) {
    const m = sql.match(/^\s*INSERT\s+IGNORE\s+INTO\s+(\w+)/i);
    insertIgnoreTable = m ? m[1].toLowerCase() : null;
    sql = sql.replace(/^\s*INSERT\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
    const target = insertIgnoreTable && CONFLICT_TARGETS[insertIgnoreTable];
    if (target) {
      sql = `${sql} ON CONFLICT ${target} DO NOTHING`;
    } else {
      sql = `${sql} ON CONFLICT DO NOTHING`;
    }
  }

  // Handle ON DUPLICATE KEY UPDATE
  if (/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i.test(sql)) {
    sql = translateUpsert(sql);
  }

  // CURDATE() -> CURRENT_DATE
  sql = sql.replace(/\bCURDATE\s*\(\s*\)/gi, 'CURRENT_DATE');

  // Append RETURNING clause for INSERT statements so callers receive insertId
  const insertMatch = sql.match(/^\s*INSERT\s+INTO\s+(\w+)/i);
  let command = 'SELECT';
  if (insertMatch) {
    command = 'INSERT';
    if (!/\bRETURNING\b/i.test(sql)) {
      const tableName = insertMatch[1].toLowerCase();
      sql = TABLES_WITHOUT_ID.has(tableName) ? `${sql} RETURNING code` : `${sql} RETURNING id`;
    }
  } else if (/^\s*UPDATE\b/i.test(sql)) {
    command = 'UPDATE';
  } else if (/^\s*DELETE\b/i.test(sql)) {
    command = 'DELETE';
  }

  sql = replacePlaceholdersOutsideQuotes(sql);

  return { sql, isNoOp: false, command };
}

module.exports = {
  CONFLICT_TARGETS,
  resolvePostgresUrl,
  replacePlaceholdersOutsideQuotes,
  translateUpsert,
  translateSqlForPostgres
};
