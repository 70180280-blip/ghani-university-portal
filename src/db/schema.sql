-- Ghani Technical & Islamic University Portal Database Schema
-- Compatible with MySQL 8.0+ and cloud MySQL (Aiven)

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
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_student_search (name, father_name),
  INDEX idx_student_program (program_code),
  FOREIGN KEY (program_code) REFERENCES programs(code) ON DELETE CASCADE
);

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
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  INDEX idx_enrollment_student (student_id),
  INDEX idx_enrollment_course (course_code),
  INDEX idx_enrollment_batch (batch),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS results (
  id INT AUTO_INCREMENT PRIMARY KEY,
  enrollment_id INT NULL,
  student_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  semester_number INT NOT NULL,
  assignment_marks DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  quiz_marks DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  mid_marks DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  final_marks DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  total_obtained DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  total_max DECIMAL(5, 2) NOT NULL DEFAULT 100.00,
  percentage DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  grade VARCHAR(4) NOT NULL DEFAULT 'F',
  grade_point DECIMAL(3, 2) NOT NULL DEFAULT 0.00,
  is_passed TINYINT(1) NOT NULL DEFAULT 1,
  is_repeated TINYINT(1) NOT NULL DEFAULT 0,
  upload_id INT NULL,
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_results_student_sem (student_id, semester_number),
  INDEX idx_results_course (course_code),
  INDEX idx_results_batch (batch),
  UNIQUE KEY uq_student_course_sem (student_id, course_code, semester_number),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS exam_hall_slips (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  UNIQUE KEY uq_slip (registration_no, semester_number)
);

CREATE TABLE IF NOT EXISTS semesters (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  semester_number INT NOT NULL,
  academic_year VARCHAR(16) NOT NULL,
  term VARCHAR(16) NOT NULL,
  sgpa DECIMAL(3, 2) NOT NULL DEFAULT 0.00,
  earned_ch INT NOT NULL DEFAULT 0,
  total_ch INT NOT NULL DEFAULT 0,
  total_obtained DECIMAL(7, 2) NOT NULL DEFAULT 0.00,
  total_max DECIMAL(7, 2) NOT NULL DEFAULT 0.00,
  percentage DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_semesters_student (student_id),
  INDEX idx_semesters_batch (batch),
  UNIQUE KEY uq_student_sem (student_id, semester_number),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS attendance (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  lecture_date DATE NOT NULL,
  status ENUM('present', 'absent', 'leave') NOT NULL DEFAULT 'present',
  remarks VARCHAR(128) NULL,
  upload_id INT NULL,
  batch VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_attendance_student_course (student_id, course_code),
  INDEX idx_attendance_date (lecture_date),
  INDEX idx_attendance_batch (batch),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS timetable (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  INDEX idx_timetable_lookup (program_code, semester_number, section),
  INDEX idx_timetable_batch (program_code, semester_number, batch),
  FOREIGN KEY (program_code) REFERENCES programs(code) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS exam_schedule (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  INDEX idx_exam_lookup (program_code, semester_number),
  INDEX idx_exam_batch (program_code, semester_number, batch),
  FOREIGN KEY (program_code) REFERENCES programs(code) ON DELETE CASCADE,
  FOREIGN KEY (course_code) REFERENCES courses(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS uploads (
  id INT AUTO_INCREMENT PRIMARY KEY,
  original_filename VARCHAR(255) NOT NULL,
  stored_filename VARCHAR(255) NOT NULL,
  file_type VARCHAR(32) NOT NULL,
  instruction TEXT NULL,
  detected_type VARCHAR(64) NULL,
  batch VARCHAR(32) NULL,
  record_count INT NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'preview',
  extracted_json LONGTEXT NULL,
  error_message TEXT NULL,
  admin_username VARCHAR(64) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_uploads_batch (batch)
);

CREATE TABLE IF NOT EXISTS admins (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  admin_username VARCHAR(64) NOT NULL,
  student_id INT NULL,
  action VARCHAR(64) NOT NULL,
  target_table VARCHAR(64) NULL,
  target_id INT NULL,
  details TEXT NULL,
  ip_address VARCHAR(45) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at)
);

CREATE TABLE IF NOT EXISTS ai_cache (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cache_key VARCHAR(128) NOT NULL UNIQUE,
  student_id INT NULL,
  feature_type VARCHAR(64) NOT NULL,
  prompt_hash VARCHAR(64) NOT NULL,
  response_content LONGTEXT NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cache_lookup (cache_key, expires_at)
);

-- ============================================================================
-- GHANI UNIVERSITY STUDENT & TEACHER COMMUNICATION SLATE TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS teachers (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS teacher_course_assignments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  teacher_id INT NOT NULL,
  course_code VARCHAR(16) NOT NULL,
  section VARCHAR(16) NOT NULL DEFAULT 'A',
  academic_year VARCHAR(32) NOT NULL DEFAULT '2026-2027',
  term VARCHAR(16) NOT NULL DEFAULT 'Fall',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  INDEX idx_tca_teacher (teacher_id),
  INDEX idx_tca_course (course_code)
);

-- ============================================================================
-- SAP PORTAL MODULES: NOTICES, STUDENT REQUESTS, ADD/DROP, SCHOLARSHIPS
-- ============================================================================

CREATE TABLE IF NOT EXISTS notices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'General',
  target_batch VARCHAR(32) NULL,
  posted_by VARCHAR(64) NOT NULL DEFAULT 'admin',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notices_batch (target_batch),
  INDEX idx_notices_created (created_at)
);

CREATE TABLE IF NOT EXISTS student_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_req_student (student_id),
  INDEX idx_req_status (status)
);

CREATE TABLE IF NOT EXISTS course_enrollment_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_creq_student (student_id),
  INDEX idx_creq_status (status)
);

CREATE TABLE IF NOT EXISTS scholarships (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_schol_student (student_id)
);


