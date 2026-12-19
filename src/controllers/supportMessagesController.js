/**
 * Two-Way Student <-> Admin Support Message Box Controller
 */

const db = require('../db/pool');
const { extractBatchKey } = require('../utils/batch');
const { publishNotification } = require('./notificationsController');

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

let tableEnsured = false;

async function ensureSupportMessagesTable() {
  if (tableEnsured) return;
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS support_messages (
        id SERIAL PRIMARY KEY,
        student_id INT NOT NULL,
        reg_no VARCHAR(32) NOT NULL,
        student_name VARCHAR(128) NOT NULL,
        batch VARCHAR(32) NULL,
        sender_role VARCHAR(16) NOT NULL DEFAULT 'student',
        message TEXT NOT NULL,
        is_read_by_admin INT NOT NULL DEFAULT 0,
        is_read_by_student INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } catch (_) {}
  tableEnsured = true;
}

// Student: fetch full conversation & mark admin replies as read
async function getStudentMessages(req, res) {
  try {
    await ensureSupportMessagesTable();
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const [rows] = await db.query(
      'SELECT id, sender_role, message, is_read_by_student, created_at FROM support_messages WHERE student_id = ? ORDER BY created_at ASC, id ASC',
      [student.id]
    );

    const hasUnread = (rows || []).some(
      (r) => r.sender_role === 'admin' && Number(r.is_read_by_student) === 0
    );
    if (hasUnread) {
      try {
        await db.query(
          "UPDATE support_messages SET is_read_by_student = 1 WHERE student_id = ? AND sender_role = 'admin' AND is_read_by_student = 0",
          [student.id]
        );
      } catch (_) {}
    }

    return res.json({
      success: true,
      messages: rows || []
    });
  } catch (err) {
    console.error('[SupportMessages] Student get error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to load messages.' });
  }
}

// Student: get unread reply count for dashboard badge
async function getStudentUnreadCount(req, res) {
  try {
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const [rows] = await db.query(
      "SELECT COUNT(*) as cnt FROM support_messages WHERE student_id = ? AND sender_role = 'admin' AND is_read_by_student = 0",
      [student.id]
    );
    const unread = rows && rows[0] ? Number(rows[0].cnt || 0) : 0;
    return res.json({ success: true, unread });
  } catch (err) {
    return res.json({ success: true, unread: 0 });
  }
}

// Student: send message to Admin
async function sendStudentMessage(req, res) {
  try {
    const student = await getSessionStudent(req);
    if (!student) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const msgText = String((req.body && req.body.message) || '').trim();
    if (!msgText) {
      return res.status(400).json({ success: false, error: 'Please write a message first.' });
    }

    await ensureSupportMessagesTable();
    const [result] = await db.query(
      `INSERT INTO support_messages (student_id, reg_no, student_name, batch, sender_role, message, is_read_by_admin, is_read_by_student)
       VALUES (?, ?, ?, ?, 'student', ?, 0, 1)`,
      [
        student.id,
        student.registration_no || student.reg_no || '',
        student.name,
        extractBatchKey(student.batch) || null,
        msgText.slice(0, 2000)
      ]
    );

    return res.json({ success: true, id: result.insertId || null });
  } catch (err) {
    console.error('[SupportMessages] Student send error:', err);
    return res.status(500).json({ success: false, error: 'Failed to send message.' });
  }
}

// Admin: list all student conversation threads + messages for selected student
async function getAdminMessages(req, res) {
  try {
    const [allRows] = await db.query(
      'SELECT * FROM support_messages ORDER BY created_at ASC, id ASC'
    );

    const threadMap = new Map();
    let totalUnread = 0;

    for (const r of (allRows || [])) {
      const sid = r.student_id;
      if (!threadMap.has(sid)) {
        threadMap.set(sid, {
          student_id: sid,
          reg_no: r.reg_no,
          student_name: r.student_name,
          batch: r.batch,
          unread_count: 0,
          last_message: r.message,
          last_sender: r.sender_role,
          last_at: r.created_at,
          messages: []
        });
      }
      const t = threadMap.get(sid);
      t.messages.push(r);
      t.last_message = r.message;
      t.last_sender = r.sender_role;
      t.last_at = r.created_at;
      if (r.sender_role === 'student' && Number(r.is_read_by_admin) === 0) {
        t.unread_count += 1;
        totalUnread += 1;
      }
    }

    // Sort threads newest activity first
    const threads = Array.from(threadMap.values()).sort(
      (a, b) => new Date(b.last_at || 0).getTime() - new Date(a.last_at || 0).getTime()
    );

    const requestedSid = req.query && req.query.studentId ? parseInt(req.query.studentId, 10) : null;
    if (requestedSid && threadMap.has(requestedSid)) {
      await db.query(
        "UPDATE support_messages SET is_read_by_admin = 1 WHERE student_id = ? AND sender_role = 'student' AND is_read_by_admin = 0",
        [requestedSid]
      );
      const selected = threadMap.get(requestedSid);
      totalUnread = Math.max(0, totalUnread - selected.unread_count);
      selected.unread_count = 0;
    }

    return res.json({
      success: true,
      totalUnread,
      threads
    });
  } catch (err) {
    console.error('[SupportMessages] Admin get error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load student messages.' });
  }
}

// Admin: reply to a student's thread
async function replyAdminMessage(req, res) {
  try {
    const studentId = parseInt(req.body && req.body.student_id, 10);
    const msgText = String((req.body && req.body.message) || '').trim();
    if (!studentId || !msgText) {
      return res.status(400).json({ success: false, error: 'Student ID and reply message are required.' });
    }

    await ensureSupportMessagesTable();
    const [stuRows] = await db.query('SELECT id, registration_no, name, batch FROM students WHERE id = ?', [studentId]);
    if (!stuRows || stuRows.length === 0) {
      return res.status(404).json({ success: false, error: 'Student not found.' });
    }
    const stu = stuRows[0];

    await db.query(
      "UPDATE support_messages SET is_read_by_admin = 1 WHERE student_id = ? AND sender_role = 'student' AND is_read_by_admin = 0",
      [studentId]
    );

    const [result] = await db.query(
      `INSERT INTO support_messages (student_id, reg_no, student_name, batch, sender_role, message, is_read_by_admin, is_read_by_student)
       VALUES (?, ?, ?, ?, 'admin', ?, 1, 0)`,
      [
        stu.id,
        stu.registration_no || stu.reg_no || '',
        stu.name,
        extractBatchKey(stu.batch) || null,
        msgText.slice(0, 2000)
      ]
    );

    await publishNotification({
      studentId: stu.id,
      targetBatch: extractBatchKey(stu.batch) || null,
      type: 'message',
      title: 'New Reply from Administration',
      body: msgText.slice(0, 160),
      url: '/'
    });

    return res.json({ success: true, id: result.insertId || null });
  } catch (err) {
    console.error('[SupportMessages] Admin reply error:', err);
    return res.status(500).json({ success: false, error: 'Failed to send reply.' });
  }
}

module.exports = {
  getStudentMessages,
  getStudentUnreadCount,
  sendStudentMessage,
  getAdminMessages,
  replyAdminMessage
};
