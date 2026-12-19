/**
 * Student Notifications & Web Push Controller
 * Delivers both:
 * 1) In-portal notification feed + unread counter badge
 * 2) Direct Desktop / OS Push Notifications (works even when portal is closed)
 */

const db = require('../db/pool');
const { extractBatchKey } = require('../utils/batch');

const VAPID_PUBLIC_KEY =
  process.env.VAPID_PUBLIC_KEY ||
  'BO9W08oVoZftuE1fpkvDSiCBq39c5xhXTSp9afiIQkefFrIIPTjp-rhZDIpFshhO8QpmS27q7cysOA5-eEUk2_Y';
const VAPID_PRIVATE_KEY =
  process.env.VAPID_PRIVATE_KEY ||
  'kivotMoXVJuTE64LxEfobM3sNt58PjWs4vwWILDZgqs';

let cachedWebPush = undefined;
function getWebPush() {
  if (cachedWebPush !== undefined) return cachedWebPush;
  try {
    const wp = require('web-push');
    wp.setVapidDetails(
      'mailto:admin@ghaniuniversity.edu.pk',
      VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY
    );
    cachedWebPush = wp;
  } catch (err) {
    console.warn('[WebPush] Lazy init warning:', err.message);
    cachedWebPush = null;
  }
  return cachedWebPush;
}

let tablesEnsured = false;

async function ensureNotificationTables() {
  if (tablesEnsured) return;
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS student_notifications (
        id SERIAL PRIMARY KEY,
        student_id INT NULL,
        target_batch VARCHAR(32) NULL,
        type VARCHAR(32) NOT NULL DEFAULT 'general',
        title VARCHAR(255) NOT NULL,
        body TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS student_notification_reads (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL UNIQUE,
        last_read_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    try {
      await db.query('ALTER TABLE student_notification_reads ADD COLUMN IF NOT EXISTS id SERIAL');
    } catch (_) {}
    await db.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL,
        batch VARCHAR(32) NULL,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } catch (_) {}
  tablesEnsured = true;
}

async function getSessionStudent(req) {
  const sid =
    (req.session && req.session.student && req.session.student.id) ||
    (req.user && req.user.id) ||
    (req.session && req.session.studentId);
  if (!sid) return null;
  const [rows] = await db.query(
    'SELECT id, registration_no, name, batch FROM students WHERE id = ?',
    [sid]
  );
  if (rows && rows[0]) return rows[0];
  if (req.session && req.session.student) return req.session.student;
  return null;
}

/**
 * Persist notification in DB and dispatch Web Push to matching subscribed browsers
 */
async function publishNotification({ studentId = null, targetBatch = null, type = 'general', title, body, url = '/' }) {
  try {
    await ensureNotificationTables();
    const cleanBatch = extractBatchKey(targetBatch) || null;
    const cleanTitle = String(title || 'Ghani University Portal').trim().slice(0, 255);
    const cleanBody = String(body || '').trim().slice(0, 2000);

    await db.query(
      'INSERT INTO student_notifications (student_id, target_batch, type, title, body) VALUES (?, ?, ?, ?, ?)',
      [studentId || null, cleanBatch, String(type || 'general').slice(0, 32), cleanTitle, cleanBody]
    );

    // Fetch matching Web Push subscriptions
    let subs = [];
    if (studentId) {
      const [rows] = await db.query('SELECT * FROM push_subscriptions WHERE student_id = ?', [studentId]);
      subs = rows || [];
    } else {
      const [rows] = await db.query('SELECT * FROM push_subscriptions');
      subs = (rows || []).filter((s) => {
        if (!cleanBatch) return true;
        const sb = extractBatchKey(s.batch);
        return sb && sb === cleanBatch;
      });
    }

    const webpush = getWebPush();
    if (webpush && subs.length > 0) {
      const payload = JSON.stringify({
        title: cleanTitle,
        body: cleanBody,
        type,
        url
      });
      await Promise.allSettled(
        subs.map(async (s) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: s.endpoint,
                keys: { p256dh: s.p256dh, auth: s.auth }
              },
              payload
            );
          } catch (pushErr) {
            // Remove expired/unsubscribed endpoints
            if (pushErr && (pushErr.statusCode === 404 || pushErr.statusCode === 410)) {
              try {
                await db.query('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
              } catch (_) {}
            }
          }
        })
      );
    }
  } catch (err) {
    console.warn('[Notifications] publishNotification warning:', err.message);
  }
}

async function getVapidPublicKey(req, res) {
  return res.json({ success: true, publicKey: VAPID_PUBLIC_KEY });
}

async function subscribePush(req, res) {
  try {
    await ensureNotificationTables();
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const sub = req.body && req.body.subscription;
    if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
      return res.status(400).json({ success: false, error: 'Invalid push subscription.' });
    }

    const stuBatch = extractBatchKey(student.batch) || null;
    const [existing] = await db.query(
      'SELECT id FROM push_subscriptions WHERE endpoint = ?',
      [sub.endpoint]
    );

    if (existing && existing.length > 0) {
      await db.query(
        'UPDATE push_subscriptions SET student_id = ?, batch = ?, p256dh = ?, auth = ? WHERE id = ?',
        [student.id, stuBatch, sub.keys.p256dh, sub.keys.auth, existing[0].id]
      );
    } else {
      await db.query(
        'INSERT INTO push_subscriptions (student_id, batch, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?)',
        [student.id, stuBatch, sub.endpoint, sub.keys.p256dh, sub.keys.auth]
      );
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('[WebPush] Subscribe error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save push subscription.' });
  }
}

async function getStudentNotifications(req, res) {
  try {
    await ensureNotificationTables();
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const studentBatch = extractBatchKey(student.batch);
    const [rows] = await db.query(
      'SELECT id, student_id, target_batch, type, title, body, created_at FROM student_notifications ORDER BY created_at DESC, id DESC LIMIT 100'
    );

    const visible = (rows || []).filter((n) => {
      if (n.student_id && Number(n.student_id) !== Number(student.id)) return false;
      if (!n.student_id) {
        const nb = extractBatchKey(n.target_batch);
        if (nb && (!studentBatch || nb !== studentBatch)) return false;
      }
      return true;
    }).slice(0, 40);

    const [readRows] = await db.query(
      'SELECT last_read_at FROM student_notification_reads WHERE student_id = ?',
      [student.id]
    );
    const lastReadMs = readRows && readRows[0] && readRows[0].last_read_at
      ? new Date(readRows[0].last_read_at).getTime()
      : 0;

    let unreadCount = 0;
    for (const n of visible) {
      const createdMs = n.created_at ? new Date(n.created_at).getTime() : 0;
      if (createdMs > lastReadMs) unreadCount += 1;
    }

    return res.json({
      success: true,
      unreadCount,
      notifications: visible
    });
  } catch (err) {
    console.error('[Notifications] Get error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to load notifications.' });
  }
}

async function markNotificationsRead(req, res) {
  try {
    await ensureNotificationTables();
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    await db.query('DELETE FROM student_notification_reads WHERE student_id = ?', [student.id]);
    await db.query('INSERT INTO student_notification_reads (student_id, last_read_at) VALUES (?, CURRENT_TIMESTAMP)', [student.id]);
    return res.json({ success: true });
  } catch (err) {
    console.error('[Notifications] Mark read error:', err);
    return res.status(500).json({ success: false, error: 'Failed to mark notifications read.' });
  }
}

module.exports = {
  publishNotification,
  getVapidPublicKey,
  subscribePush,
  getStudentNotifications,
  markNotificationsRead
};
