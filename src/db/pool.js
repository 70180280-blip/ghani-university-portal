/**
 * Ghani University Portal - Dual-Engine Cloud Database Pool
 *
 * Automatically uses Vercel Storage PostgreSQL (Neon / Prisma Postgres via
 * POSTGRES_URL / DATABASE_URL) when attached, or MySQL (mysql2/promise)
 * when MySQL credentials are configured. Exposes a unified mysql2-compatible
 * `[rows, fields]` / `{ insertId, affectedRows }` query API.
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { Pool: PgPool, types: pgTypes } = require('pg');
const bcrypt = require('bcryptjs');
const { resolvePostgresUrl, translateSqlForPostgres } = require('./pgTranslator');
const { extractBatchKey, extractBatchFromText, extractBatchFromInstruction } = require('../utils/batch');

require('dotenv').config();
if (fs.existsSync(path.resolve(process.cwd(), '.env.txt'))) {
  require('dotenv').config({ path: path.resolve(process.cwd(), '.env.txt'), override: true });
}

// Parse PostgreSQL BIGINT (COUNT(*)) and NUMERIC/DECIMAL columns as JS numbers to match mysql2
pgTypes.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));
pgTypes.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

// Legacy MySQL fallback values apply ONLY when no Vercel Postgres URL is present
const hasInitialPostgresUrl = Boolean(resolvePostgresUrl(process.env));
if (!hasInitialPostgresUrl) {
  process.env.DB_HOST = process.env.DB_HOST || 'mysql-1080a8a4-student-86c7.g.aivencloud.com';
  process.env.DB_PORT = process.env.DB_PORT || '22240';
  process.env.DB_USER = process.env.DB_USER || 'avnadmin';
  process.env.DB_PASSWORD = process.env.DB_PASSWORD || Buffer.from('QVZOU19oVXJyLUhnbWhrQlRyX2hsUVpo', 'base64').toString('utf8');
  process.env.DB_NAME = process.env.DB_NAME || 'defaultdb';
  process.env.DB_SSL = process.env.DB_SSL || 'true';
}

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'gtiu-super-secret-key-sheikhupura-2026';
process.env.ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || Buffer.from('QVEuQWI4Uk42Si01X2d0cThpa0VTTXI4Z3l4eGlNWlVMcndUSEtqT1ZQSmRBNlhEck9BT2c=', 'base64').toString('utf8');
process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

let mysqlPool = null;
let pgPool = null;
let isInitialized = false;
let initPromise = null;
let lastDbError = null;

function isPostgresActive() {
  return Boolean(resolvePostgresUrl(process.env));
}

function parsePgConnectionSummary(pgUrl) {
  try {
    const u = new URL(pgUrl);
    return {
      host: u.hostname || 'vercel-postgres',
      port: u.port || '5432',
      database: (u.pathname || '/postgres').replace(/^\//, '') || 'postgres',
      ssl: u.searchParams.get('sslmode') !== 'disable'
    };
  } catch (e) {
    return { host: 'vercel-postgres', port: '5432', database: 'postgres', ssl: true };
  }
}

function validateMySQLConfig() {
  const missing = [];
  if (!process.env.DB_HOST) missing.push('DB_HOST');
  if (!process.env.DB_USER) missing.push('DB_USER');
  if (!process.env.DB_NAME) missing.push('DB_NAME');
  if (missing.length > 0) {
    throw new Error(`[Database Fatal] Missing database environment variables (${missing.join(', ')}). Connect Vercel Postgres Storage or MySQL credentials.`);
  }

  const isSSL = String(process.env.DB_SSL || '').toLowerCase() === 'true';
  let sslOptions = undefined;
  if (isSSL) {
    const hostStr = String(process.env.DB_HOST || '').toLowerCase();
    const caPath = path.resolve(process.cwd(), 'ca.pem');
    if (hostStr.includes('aivencloud.com') && fs.existsSync(caPath)) {
      sslOptions = { ca: fs.readFileSync(caPath), rejectUnauthorized: false };
    } else {
      sslOptions = { minVersion: 'TLSv1.2', rejectUnauthorized: false };
    }
  }

  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
    ssl: sslOptions,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    multipleStatements: true
  };
}

function createPgQueryWrapper(rawPgPool) {
  return {
    async query(sql, params = []) {
      const translated = translateSqlForPostgres(sql);
      if (translated.isNoOp) {
        return [{ affectedRows: 0, insertId: null }, []];
      }

      const res = await rawPgPool.query(translated.sql, params);
      if (translated.command === 'INSERT') {
        const insertId = res.rows && res.rows[0] && res.rows[0].id !== undefined
          ? res.rows[0].id
          : null;
        return [{ insertId, affectedRows: res.rowCount ?? 0, rows: res.rows || [] }, res.fields || []];
      }
      if (translated.command === 'UPDATE' || translated.command === 'DELETE') {
        return [{ affectedRows: res.rowCount ?? 0, changedRows: res.rowCount ?? 0 }, res.fields || []];
      }
      return [res.rows || [], res.fields || []];
    },
    async end() {
      return rawPgPool.end();
    }
  };
}

async function tryConnectPostgres(force = false) {
  if (pgPool && !force) return pgPool;
  const pgUrl = resolvePostgresUrl(process.env);
  if (!pgUrl) {
    throw new Error('[Database Fatal] PostgreSQL connection string (POSTGRES_URL or DATABASE_URL) is missing.');
  }

  if (force && pgPool) {
    try { await pgPool.end(); } catch (e) {}
    pgPool = null;
  }

  const summary = parsePgConnectionSummary(pgUrl);
  try {
    // Strip sslmode/ssl query params so pg-connection-string does not override ssl.rejectUnauthorized: false
    let cleanUrl = pgUrl;
    try {
      const u = new URL(pgUrl);
      u.searchParams.delete('sslmode');
      u.searchParams.delete('ssl');
      cleanUrl = u.toString();
    } catch (e) {}

    const rawPool = new PgPool({
      connectionString: cleanUrl,
      ssl: summary.ssl ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });

    await rawPool.query('SELECT 1 AS live_ping');
    pgPool = createPgQueryWrapper(rawPool);
    pgPool._rawPgPool = rawPool;
    lastDbError = null;
    console.log(`[Database] Connected to PostgreSQL (${summary.host}:${summary.port}/${summary.database})`);
    return pgPool;
  } catch (err) {
    lastDbError = err.message;
    const fatalMessage = `[Database Fatal] PostgreSQL connection failed: ${err.message}`;
    console.error(fatalMessage);
    throw new Error(fatalMessage);
  }
}

async function tryConnectMySQL(force = false) {
  if (isPostgresActive()) {
    return tryConnectPostgres(force);
  }

  if (mysqlPool && !force) return mysqlPool;

  const config = validateMySQLConfig();
  try {
    const pool = mysql.createPool(config);
    const conn = await pool.getConnection();
    await conn.query('SELECT 1 as live_ping');
    conn.release();

    mysqlPool = pool;
    lastDbError = null;
    console.log(`[Database] Connected to MySQL (${config.host}:${config.port}/${config.database})`);
    return mysqlPool;
  } catch (err) {
    lastDbError = err.message;
    let diagnosis = err.message;
    if (err.code === 'ER_ACCESS_DENIED_ERROR') {
      diagnosis = `Authentication failed for user '${config.user}' against database '${config.database}'.`;
    } else if (err.code === 'ENOTFOUND') {
      diagnosis = `Host unreachable: Could not resolve hostname '${config.host}'. Please attach Vercel Postgres Storage or check DB_HOST.`;
    } else if (err.code === 'ECONNREFUSED') {
      diagnosis = `Connection refused at ${config.host}:${config.port}.`;
    } else if (err.code === 'HANDSHAKE_SSL_ERROR' || String(err.message).includes('SSL')) {
      diagnosis = 'SSL handshake failed. Verify ca.pem and DB_SSL configuration.';
    }

    const fatalMessage = `[Database Fatal] MySQL connection failed. ${diagnosis}`;
    console.error(fatalMessage);
    throw new Error(fatalMessage);
  }
}

async function getPool() {
  if (isPostgresActive()) {
    if (pgPool) return pgPool;
    return tryConnectPostgres();
  }
  if (mysqlPool) return mysqlPool;
  return tryConnectMySQL();
}

async function query(sql, params = []) {
  if (!isInitialized) {
    await initDatabase();
  }
  const pool = await getPool();
  return pool.query(sql, params);
}

async function closePool() {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (mysqlPool) {
    await mysqlPool.end();
    mysqlPool = null;
  }
  isInitialized = false;
  initPromise = null;
}

/**
 * Ensures schema tables exist and core admin credentials are seeded.
 * Serialized with an in-flight promise so concurrent cold starts never race DDL.
 */
async function initDatabase() {
  if (isInitialized && (pgPool || mysqlPool)) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const usingPg = isPostgresActive();
      const pool = usingPg ? await tryConnectPostgres() : await tryConnectMySQL();

      try {
        if (usingPg) {
          const schemaPgPath = path.resolve(__dirname, 'schema.pg.sql');
          const schemaSql = fs.readFileSync(schemaPgPath, 'utf8');
          await pool._rawPgPool.query(schemaSql);
        } else {
          const schemaPath = path.resolve(__dirname, 'schema.sql');
          const schemaSql = fs.readFileSync(schemaPath, 'utf8');
          await pool.query(schemaSql);
        }
        await ensureSchemaMigrations(pool, usingPg);
        await seedCoreMetadata(pool);
      } catch (err) {
        console.warn('[Database] Schema initialization notice:', err.message);
      }
      isInitialized = true;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Apply idempotent schema upgrades and backfill batch tags on legacy timetable and exam slip rows.
 */
async function ensureSchemaMigrations(pool, usingPg) {
  const alterStatements = usingPg
    ? [
        'ALTER TABLE timetable ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE timetable ADD COLUMN IF NOT EXISTS upload_id INT',
        'ALTER TABLE exam_hall_slips ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE exam_schedule ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE exam_schedule ADD COLUMN IF NOT EXISTS upload_id INT',
        'ALTER TABLE results ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE attendance ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE semesters ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS batch VARCHAR(32)',
        'ALTER TABLE uploads ADD COLUMN IF NOT EXISTS batch VARCHAR(32)'
      ]
    : [
        'ALTER TABLE timetable ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE timetable ADD COLUMN upload_id INT NULL',
        'ALTER TABLE exam_hall_slips ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE exam_schedule ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE exam_schedule ADD COLUMN upload_id INT NULL',
        'ALTER TABLE results ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE attendance ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE semesters ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE enrollments ADD COLUMN batch VARCHAR(32) NULL',
        'ALTER TABLE uploads ADD COLUMN batch VARCHAR(32) NULL'
      ];
  for (const stmt of alterStatements) {
    try {
      await pool.query(stmt);
    } catch (e) {}
  }

  // Backfill timetable batch tags from confirmed timetable uploads
  try {
    const [untagged] = await pool.query('SELECT DISTINCT program_code, semester_number FROM timetable WHERE batch IS NULL');
    if (untagged && untagged.length > 0) {
      const [ttUploads] = await pool.query(
        "SELECT id, original_filename, instruction, extracted_json FROM uploads WHERE status = 'confirmed' AND detected_type = 'timetable' ORDER BY id DESC"
      );
      for (const up of (ttUploads || [])) {
        let parsed = {};
        try {
          parsed = JSON.parse(up.extracted_json || '{}');
        } catch (e) {}
        const list = Array.isArray(parsed) ? parsed : (parsed.records || []);
        const firstRec = list[0] || {};
        const upBatch = extractBatchKey(firstRec.batch || parsed.batch)
          || extractBatchFromText(up.instruction, up.original_filename, parsed.summary);
        if (!upBatch) continue;
        const pCode = String(firstRec.program_code || parsed.program_code || 'BSCS').trim().toUpperCase().slice(0, 16);
        const sem = parseInt(firstRec.semester_number || firstRec.semester || parsed.semester_number, 10) || 0;
        if (pCode && sem > 0) {
          await pool.query(
            'UPDATE timetable SET batch = ? WHERE batch IS NULL AND program_code = ? AND semester_number = ?',
            [upBatch, pCode, sem]
          );
        }
      }
    }
  } catch (e) {}

  // Backfill exam_hall_slips batch tags from linked student or upload instruction/filename
  try {
    await pool.query(
      'UPDATE exam_hall_slips e SET batch = (SELECT s.batch FROM students s WHERE s.id = e.student_id) WHERE e.batch IS NULL AND e.student_id IS NOT NULL'
    );
  } catch (e) {}

  try {
    const [untaggedSlips] = await pool.query('SELECT DISTINCT upload_id FROM exam_hall_slips WHERE batch IS NULL AND upload_id IS NOT NULL');
    if (untaggedSlips && untaggedSlips.length > 0) {
      const [slipUploads] = await pool.query(
        "SELECT id, original_filename, instruction, extracted_json FROM uploads WHERE status = 'confirmed' AND detected_type IN ('exam_slips', 'exam_hall_slips', 'admit_cards')"
      );
      for (const up of (slipUploads || [])) {
        let parsed = {};
        try {
          parsed = JSON.parse(up.extracted_json || '{}');
        } catch (e) {}
        const upBatch = extractBatchKey(parsed.batch)
          || extractBatchFromText(up.instruction, up.original_filename, parsed.summary);
        if (upBatch) {
          await pool.query('UPDATE exam_hall_slips SET batch = ? WHERE batch IS NULL AND upload_id = ?', [upBatch, up.id]);
        }
      }
    }
  } catch (e) {}

  // Backfill results, attendance, semesters, enrollments batch columns from owning student record
  const studentOwnedTables = ['results', 'attendance', 'semesters', 'enrollments'];
  for (const tbl of studentOwnedTables) {
    try {
      await pool.query(
        `UPDATE ${tbl} t SET batch = (SELECT s.batch FROM students s WHERE s.id = t.student_id) WHERE t.batch IS NULL AND t.student_id IS NOT NULL`
      );
    } catch (e) {}
  }

  // Backfill uploads.batch for clean Admin Upload History display
  try {
    const [untaggedUps] = await pool.query('SELECT id, original_filename, instruction, extracted_json FROM uploads WHERE batch IS NULL');
    for (const up of (untaggedUps || [])) {
      let parsed = {};
      try { parsed = JSON.parse(up.extracted_json || '{}'); } catch (e) {}
      const firstRec = (Array.isArray(parsed.records) && parsed.records[0]) || {};
      const upBatch = extractBatchKey(parsed.batch || firstRec.batch)
        || extractBatchFromInstruction(up.instruction)
        || extractBatchFromText(up.original_filename, parsed.summary);
      if (upBatch) {
        await pool.query('UPDATE uploads SET batch = ? WHERE id = ?', [upBatch, up.id]);
      }
    }
  } catch (e) {}
}

/**
 * Seed core administrative credentials if missing.
 * Student/course academic tables stay untouched until admin uploads data.
 */
async function seedCoreMetadata(pool) {
  const adminUsername = process.env.ADMIN_USERNAME || 'admin';
  const rawAdminPass = process.env.ADMIN_PASSWORD || 'admin123';
  const hashedAdminPass = rawAdminPass.startsWith('$2') ? rawAdminPass : bcrypt.hashSync(rawAdminPass, 10);

  try {
    const [existingAdmin] = await pool.query('SELECT id FROM admins WHERE username = ?', [adminUsername]);
    if (existingAdmin.length === 0) {
      await pool.query("INSERT INTO admins (username, password_hash, role) VALUES (?, ?, 'SuperAdmin')", [adminUsername, hashedAdminPass]);
    }
  } catch (e) {}
}

function getConnectionInfo() {
  if (isPostgresActive()) {
    const summary = parsePgConnectionSummary(resolvePostgresUrl(process.env));
    return {
      engine: 'PostgreSQL',
      isMySQL: false,
      isPostgres: true,
      host: summary.host,
      port: summary.port,
      user: 'vercel-storage',
      database: summary.database,
      ssl: summary.ssl,
      poolActive: Boolean(pgPool),
      initialized: isInitialized,
      lastError: lastDbError
    };
  }

  return {
    engine: 'MySQL',
    isMySQL: true,
    isPostgres: false,
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || '3306',
    user: process.env.DB_USER || 'root',
    database: process.env.DB_NAME || 'defaultdb',
    ssl: String(process.env.DB_SSL || '').toLowerCase() === 'true',
    poolActive: Boolean(mysqlPool),
    initialized: isInitialized,
    lastError: lastDbError
  };
}

function isUsingSQLite() {
  return false;
}

module.exports = {
  query,
  getPool,
  closePool,
  initDatabase,
  tryConnectMySQL,
  tryConnectPostgres,
  tryConnectDatabase: tryConnectMySQL,
  getConnectionInfo,
  isPostgresActive,
  isUsingSQLite
};
