-- Ghani Technical & Islamic University Portal Database Schema
-- Compatible with PostgreSQL 14+ (Vercel Postgres / Neon / Prisma Postgres)

CREATE TABLE IF NOT EXISTS programs (
  code VARCHAR(16) PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  degree_title VARCHAR(128) NOT NULL,
  total_credit_hours INT NOT NULL DEFAULT 130,
  total_semesters INT NOT NULL DEFAULT 8,
  department VARCHAR(128) NOT NULL,
  faculty VARCHAR(128) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  registration_no VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(128) NOT NULL,
  father_name VARCHAR(128) NOT NULL,
  email VARCHAR(128) NULL,
  phone VARCHAR(32) NULL,
  father_phone VARCHAR(32) NULL,
  program_code VARCHAR(16) NOT NULL DEFAULT 'BSCS',
  batch VARCHAR(16) NOT NULL DEFAULT 'Fall 2024',
  current_semester INT NOT NULL DEFAULT 1,
  status VARCHAR(32) NOT NULL DEFAULT 'Active',
  dob DATE NULL,
  pin VARCHAR(16) NULL,
  address VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (program_code) REFERENCES programs(code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_student_search ON students (name, father_name);
CREATE INDEX IF NOT EXISTS idx_student_program ON students (program_code);

CREATE TABLE IF NOT EXISTS courses (
  code VARCHAR(16) PRIMARY KEY,
  title VARCHAR(128) NOT NULL,
  credit_hours INT NOT NULL DEFAULT 3,
  lecture_hours INT NOT NULL DEFAULT 3,
  lab_hours INT NOT NULL DEFAULT 0,
  department VARCHAR(128) NOT NULL,
  prerequisite VARCHAR(64) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS enrollments (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  semester_number INT NOT NULL,
  teacher_name VARCHAR(128) NOT NULL,
  section VARCHAR(8) NOT NULL DEFAULT 'A',
  academic_year VARCHAR(16) NOT NULL DEFAULT '2023-2024',
  term VARCHAR(16) NOT NULL DEFAULT 'Spring',
  status VARCHAR(32) NOT NULL DEFAULT 'Completed',
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_enrollment_student ON enrollments (student_id);
CREATE INDEX IF NOT EXISTS idx_enrollment_course ON enrollments (course_code);
CREATE INDEX IF NOT EXISTS idx_enrollment_batch ON enrollments (batch);

CREATE TABLE IF NOT EXISTS results (
  id SERIAL PRIMARY KEY,
  enrollment_id INT NULL,
  student_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  semester_number INT NOT NULL,
  assignment_marks NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  quiz_marks NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  mid_marks NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  final_marks NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  total_obtained NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  total_max NUMERIC(5, 2) NOT NULL DEFAULT 100.00,
  percentage NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  grade VARCHAR(4) NOT NULL DEFAULT 'F',
  grade_point NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
  is_passed SMALLINT NOT NULL DEFAULT 1,
  is_repeated SMALLINT NOT NULL DEFAULT 0,
  upload_id INT NULL,
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_student_course_sem UNIQUE (student_id, course_code, semester_number),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

ALTER TABLE results ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_results_student_sem ON results (student_id, semester_number);
CREATE INDEX IF NOT EXISTS idx_results_course ON results (course_code);
CREATE INDEX IF NOT EXISTS idx_results_batch ON results (batch);

CREATE TABLE IF NOT EXISTS exam_hall_slips (
  id SERIAL PRIMARY KEY,
  upload_id INT NULL,
  student_id INT NULL,
  registration_no VARCHAR(100),
  student_name VARCHAR(255),
  father_name VARCHAR(255),
  roll_number VARCHAR(100),
  program_code VARCHAR(100),
  semester_number INT,
  batch VARCHAR(32) NULL,
  exam_venue VARCHAR(255),
  schedule_json TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_slip UNIQUE (registration_no, semester_number)
);

ALTER TABLE exam_hall_slips ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_slips_batch ON exam_hall_slips (program_code, semester_number, batch);

CREATE TABLE IF NOT EXISTS semesters (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL,
  semester_number INT NOT NULL,
  academic_year VARCHAR(16) NOT NULL,
  term VARCHAR(16) NOT NULL,
  sgpa NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
  earned_ch INT NOT NULL DEFAULT 0,
  total_ch INT NOT NULL DEFAULT 0,
  total_obtained NUMERIC(7, 2) NOT NULL DEFAULT 0.00,
  total_max NUMERIC(7, 2) NOT NULL DEFAULT 0.00,
  percentage NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_student_sem UNIQUE (student_id, semester_number),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

ALTER TABLE semesters ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_semesters_student ON semesters (student_id);
CREATE INDEX IF NOT EXISTS idx_semesters_batch ON semesters (batch);

CREATE TABLE IF NOT EXISTS attendance (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  lecture_date DATE NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'absent', 'leave')),
  remarks VARCHAR(128) NULL,
  upload_id INT NULL,
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

ALTER TABLE attendance ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_attendance_student_course ON attendance (student_id, course_code);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance (lecture_date);
CREATE INDEX IF NOT EXISTS idx_attendance_batch ON attendance (batch);

CREATE TABLE IF NOT EXISTS timetable (
  id SERIAL PRIMARY KEY,
  program_code VARCHAR(16) NOT NULL,
  semester_number INT NOT NULL,
  batch VARCHAR(32) NULL,
  upload_id INT NULL,
  section VARCHAR(8) NOT NULL DEFAULT 'A',
  day_of_week VARCHAR(16) NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  course_title VARCHAR(128) NOT NULL,
  teacher_name VARCHAR(128) NOT NULL,
  room VARCHAR(32) NOT NULL,
  FOREIGN KEY (program_code) REFERENCES programs(code) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

ALTER TABLE timetable ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
ALTER TABLE timetable ADD COLUMN IF NOT EXISTS upload_id INT;
CREATE INDEX IF NOT EXISTS idx_timetable_lookup ON timetable (program_code, semester_number, section);
CREATE INDEX IF NOT EXISTS idx_timetable_batch ON timetable (program_code, semester_number, batch);

CREATE TABLE IF NOT EXISTS exam_schedule (
  id SERIAL PRIMARY KEY,
  program_code VARCHAR(16) NOT NULL,
  semester_number INT NOT NULL,
  batch VARCHAR(32) NULL,
  upload_id INT NULL,
  course_code VARCHAR(16) NOT NULL,
  course_title VARCHAR(128) NOT NULL,
  exam_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  room VARCHAR(128) NOT NULL,
  seat_no_prefix VARCHAR(32) NULL,
  FOREIGN KEY (program_code) REFERENCES programs(code) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

ALTER TABLE exam_schedule ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
ALTER TABLE exam_schedule ADD COLUMN IF NOT EXISTS upload_id INT;
CREATE INDEX IF NOT EXISTS idx_exam_lookup ON exam_schedule (program_code, semester_number);
CREATE INDEX IF NOT EXISTS idx_exam_batch ON exam_schedule (program_code, semester_number, batch);

CREATE TABLE IF NOT EXISTS uploads (
  id SERIAL PRIMARY KEY,
  original_filename VARCHAR(255) NOT NULL,
  stored_filename VARCHAR(255) NOT NULL,
  file_type VARCHAR(32) NOT NULL,
  instruction TEXT NULL,
  detected_type VARCHAR(64) NULL,
  batch VARCHAR(32) NULL,
  record_count INT NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'preview',
  extracted_json TEXT NULL,
  error_message TEXT NULL,
  admin_username VARCHAR(64) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE uploads ADD COLUMN IF NOT EXISTS batch VARCHAR(32);
CREATE INDEX IF NOT EXISTS idx_uploads_batch ON uploads (batch);

CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  admin_username VARCHAR(64) NOT NULL,
  student_id INT NULL,
  action VARCHAR(64) NOT NULL,
  target_table VARCHAR(64) NULL,
  target_id INT NULL,
  details TEXT NULL,
  ip_address VARCHAR(45) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at);

CREATE TABLE IF NOT EXISTS ai_cache (
  id SERIAL PRIMARY KEY,
  cache_key VARCHAR(128) NOT NULL UNIQUE,
  student_id INT NULL,
  feature_type VARCHAR(64) NOT NULL,
  prompt_hash VARCHAR(64) NOT NULL,
  response_content TEXT NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cache_lookup ON ai_cache (cache_key, expires_at);

CREATE TABLE IF NOT EXISTS teachers (
  id SERIAL PRIMARY KEY,
  teacher_id VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(128) NOT NULL,
  email VARCHAR(128) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  department VARCHAR(128) NOT NULL DEFAULT 'Computer Science',
  designation VARCHAR(64) NOT NULL DEFAULT 'Assistant Professor',
  phone VARCHAR(32) NULL,
  office_room VARCHAR(64) NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Active',
  avatar_url VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS teacher_course_assignments (
  id SERIAL PRIMARY KEY,
  teacher_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  section VARCHAR(16) NOT NULL DEFAULT 'A',
  academic_year VARCHAR(32) NOT NULL DEFAULT '2026-2027',
  term VARCHAR(16) NOT NULL DEFAULT 'Fall',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tca_teacher ON teacher_course_assignments (teacher_id);
CREATE INDEX IF NOT EXISTS idx_tca_course ON teacher_course_assignments (course_code);

-- ============================================================================
-- SAP PORTAL MODULES: NOTICES, STUDENT REQUESTS, ADD/DROP, SCHOLARSHIPS
-- ============================================================================

CREATE TABLE IF NOT EXISTS notices (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'General',
  target_batch VARCHAR(32) NULL,
  posted_by VARCHAR(64) NOT NULL DEFAULT 'admin',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notices_batch ON notices (target_batch);
CREATE INDEX IF NOT EXISTS idx_notices_created ON notices (created_at);

CREATE TABLE IF NOT EXISTS student_requests (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL,
  reg_no VARCHAR(32) NOT NULL,
  student_name VARCHAR(128) NOT NULL,
  batch VARCHAR(32) NULL,
  request_type VARCHAR(64) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  details TEXT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending',
  admin_remarks TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_req_student ON student_requests (student_id);
CREATE INDEX IF NOT EXISTS idx_req_status ON student_requests (status);

CREATE TABLE IF NOT EXISTS course_enrollment_requests (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL,
  reg_no VARCHAR(32) NOT NULL,
  student_name VARCHAR(128) NOT NULL,
  batch VARCHAR(32) NULL,
  course_code VARCHAR(32) NOT NULL,
  course_title VARCHAR(128) NOT NULL,
  action_type VARCHAR(16) NOT NULL DEFAULT 'Add',
  reason TEXT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending',
  admin_remarks TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_creq_student ON course_enrollment_requests (student_id);
CREATE INDEX IF NOT EXISTS idx_creq_status ON course_enrollment_requests (status);

CREATE TABLE IF NOT EXISTS scholarships (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL,
  reg_no VARCHAR(32) NOT NULL,
  batch VARCHAR(32) NULL,
  scholarship_name VARCHAR(160) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'Merit',
  concession_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  amount_pkr DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  academic_session VARCHAR(32) NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Active',
  remarks TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_schol_student ON scholarships (student_id);
