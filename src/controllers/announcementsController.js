/**
 * Official University Announcements / Broadcast Controller
 * Allows Admin to broadcast announcements to All Enrolled Students or a specific Batch (e.g., 2022..2026).
 */

const db = require('../db/pool');
const { extractBatchKey } = require('../utils/batch');
const { publishNotification } = require('./notificationsController');

let announcementsTableEnsured = false;

async function ensureAnnouncementsTable() {
  if (announcementsTableEnsured) return;
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS announcements (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        category VARCHAR(32) NOT NULL DEFAULT 'General',
        target_batch VARCHAR(32) NULL,
        posted_by VARCHAR(64) NOT NULL DEFAULT 'admin',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } catch (_) {}
  announcementsTableEnsured = true;
}

async function getSessionStudent(req) {
  const sid =
    (req.session && req.session.student && req.session.student.id) ||
    (req.user && req.user.id) ||
    (req.session && req.session.studentId);
  if (!sid) return null;
  const [rows] = await db.query('SELECT id, registration_no, name, batch FROM students WHERE id = ?', [sid]);
  if (rows && rows[0]) return rows[0];
  if (req.session && req.session.student) return req.session.student;
  return null;
}

// Student: fetch announcements targeting All Batches OR the student's specific batch
async function getStudentAnnouncements(req, res) {
  try {
    await ensureAnnouncementsTable();
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const studentBatch = extractBatchKey(student.batch);
    const [rows] = await db.query(
      'SELECT id, title, message, category, target_batch, posted_by, created_at FROM announcements ORDER BY created_at DESC, id DESC'
    );

    const visible = (rows || []).filter((a) => {
      const target = extractBatchKey(a.target_batch);
      return !target || (studentBatch && target === studentBatch);
    });

    return res.json({
      success: true,
      batch: studentBatch || null,
      announcements: visible
    });
  } catch (err) {
    console.error('[Announcements] Student get error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to load announcements.' });
  }
}

// Admin: list all announcements
async function getAdminAnnouncements(req, res) {
  try {
    await ensureAnnouncementsTable();
    const [rows] = await db.query(
      'SELECT id, title, message, category, target_batch, posted_by, created_at FROM announcements ORDER BY created_at DESC, id DESC'
    );
    return res.json({ success: true, announcements: rows || [] });
  } catch (err) {
    console.error('[Announcements] Admin get error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to load announcements.' });
  }
}

// Admin: publish announcement to All Students or a specific Batch
async function createAdminAnnouncement(req, res) {
  try {
    await ensureAnnouncementsTable();
    const { title, message, category, target_batch } = req.body || {};
    if (!String(title || '').trim() || !String(message || '').trim()) {
      return res.status(400).json({ success: false, error: 'Title and announcement message are required.' });
    }

    const cleanBatch = extractBatchKey(target_batch) || null;
    const postedBy = (req.session && req.session.adminUsername) || 'admin';

    const [result] = await db.query(
      'INSERT INTO announcements (title, message, category, target_batch, posted_by) VALUES (?, ?, ?, ?, ?)',
      [
        String(title).trim().slice(0, 255),
        String(message).trim().slice(0, 4000),
        String(category || 'General').trim().slice(0, 32),
        cleanBatch,
        postedBy
      ]
    );

    await publishNotification({
      targetBatch: cleanBatch,
      type: 'announcement',
      title: `Announcement: ${String(title).trim()}`,
      body: String(message).trim().slice(0, 220),
      url: '/'
    });

    return res.json({ success: true, id: result.insertId || null });
  } catch (err) {
    console.error('[Announcements] Admin create error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to publish announcement.' });
  }
}

// Admin: delete announcement
async function deleteAdminAnnouncement(req, res) {
  try {
    await ensureAnnouncementsTable();
    await db.query('DELETE FROM announcements WHERE id = ?', [req.params.id]);
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message || 'Failed to delete announcement.' });
  }
}

module.exports = {
  getStudentAnnouncements,
  getAdminAnnouncements,
  createAdminAnnouncement,
  deleteAdminAnnouncement
};
