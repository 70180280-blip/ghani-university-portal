/**
 * Ghani University Portal - Student Frontend Engine (Bulletproof)
 * 
 * Manages:
 * - Student authentication (Name + Father's Name + Reg No + Optional Verification)
 * - Dark & Light theme toggle
 * - SAP Fiori Tiles with live counters
 * - Modular ERP screens (Results, Attendance, Transcript, Timetable, Degree Audit, Admit Card)
 * - AI Assistant Chat, Performance Insights, What-If Simulator
 * - Chart.js visualizations (with graceful fallback if offline)
 */

// Global State
let currentStudent = null;
let currentView = 'dashboard';
let sgpaChartInstance = null;
let attendanceChartInstance = null;
let currentAttendanceData = null;

// ============================================================================
// TOP-LEVEL GLOBAL FUNCTIONS (Immediately accessible to all inline onclick handlers)
// ============================================================================

window.openView = function (viewName) {
  const container = document.getElementById('view-modal-container');
  const title = document.getElementById('view-modal-title');
  const body = document.getElementById('view-modal-body');

  if (!container || !title || !body) return;

  if (viewName === 'timetable') {
    currentTimetableState = { container: body, data: null, selectedDay: 'all', viewMode: 'cards' };
  }
  if (currentStudent) {
    loadDashboard();
  }
  container.classList.remove('hidden');
  body.innerHTML = '<div class="flex justify-center p-12"><div class="animate-spin rounded-full h-10 w-10 border-b-2 border-sky-500"></div></div>';

  switch (viewName) {
    case 'results':
      title.innerText = 'My Academic Results & SGPA Trend';
      loadResultsView(body);
      break;
    case 'attendance':
      title.innerText = 'Attendance Audit & Course Breakdown';
      loadAttendanceView(body);
      break;
    case 'transcript':
      title.innerText = 'Official Interim Academic Transcript';
      loadTranscriptView(body);
      break;
    case 'registered-courses':
    case 'active-courses':
    case 'courses':
      title.innerText = 'Active Registered Courses Load';
      loadRegisteredCoursesView(body);
      break;
    case 'timetable':
      title.innerText = 'Weekly Lecture Timetable';
      loadTimetableView(body);
      break;
    case 'degree-audit':
      title.innerText = 'Degree Audit & Graduation Progress';
      loadDegreeAuditView(body);
      break;
    case 'personal-details':
      title.innerText = 'Student Profile & University Records';
      loadPersonalDetailsView(body);
      break;
    case 'admit-card':
      title.innerText = 'Examination Admit Card';
      loadAdmitCardView(body);
      break;
    case 'academic-calendar': {
      const liveSession = (window.GU_LIVE_TIME && window.GU_LIVE_TIME.getAcademicSession()) || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`;
      title.innerText = `Ghani University - Official Academic Calendar ${liveSession}`;
      loadAcademicCalendarView(body);
      break;
    }
    case 'what-if':
      title.innerText = 'CGPA Goal Calculator & Simulator';
      loadWhatIfView(body);
      break;
    case 'exam-schedule':
      title.innerText = 'Examination Date Sheet';
      loadExamScheduleView(body);
      break;
    case 'notices':
      title.innerText = 'Official Notices & Announcements';
      loadNoticesView(body);
      break;
    case 'requests':
      title.innerText = 'Student Requests & Clearance Desk';
      loadStudentRequestsView(body);
      break;
    case 'course-requests':
      title.innerText = 'Course Add / Drop Request';
      loadCourseRequestsView(body);
      break;
    case 'scholarships':
      title.innerText = 'Scholarships & Financial Aid Status';
      loadScholarshipsView(body);
      break;
    case 'change-password':
      title.innerText = 'Change Portal Password';
      loadChangePasswordView(body);
      break;
    default:
      window.closeViewModal();
  }
};

window.closeViewModal = function () {
  const container = document.getElementById('view-modal-container');
  if (container) container.classList.add('hidden');
  if (sgpaChartInstance) {
    try { sgpaChartInstance.destroy(); } catch (e) { }
    sgpaChartInstance = null;
  }
  if (attendanceChartInstance) {
    try { attendanceChartInstance.destroy(); } catch (e) { }
    attendanceChartInstance = null;
  }
};

window.quickFillStudent = function (reg, name, father) {
  const regInput = document.getElementById('login-reg-no');
  const nameInput = document.getElementById('login-student-name');
  const fatherInput = document.getElementById('login-father-name');

  if (regInput) regInput.value = reg;
  if (nameInput) nameInput.value = name;
  if (fatherInput) fatherInput.value = father;

  // Auto trigger form submit
  const form = document.getElementById('student-login-form');
  if (form) {
    form.dispatchEvent(new Event('submit'));
  }
};

// Quick prompt helper retired.

window.runWhatIfSimulation = async function () {
  const selects = document.querySelectorAll('.sim-grade');
  const simulatedCourses = Array.from(selects).map(s => ({
    courseCode: s.dataset.code,
    creditHours: Number(s.dataset.ch),
    simulatedGrade: s.value
  }));

  // Compute locally using standard HEC Quality Points & Credit Hours Formula
  let semQualityPoints = 0;
  let semCH = 0;
  const gradePoints = { 'A': 4.00, 'A-': 3.67, 'B+': 3.33, 'B': 3.00, 'C': 2.00, 'F': 0.00 };

  simulatedCourses.forEach(c => {
    const gp = gradePoints[c.grade] !== undefined ? gradePoints[c.grade] : 3.00;
    semQualityPoints += gp * c.credit_hours;
    semCH += c.credit_hours;
  });

  const semSGPA = semCH > 0 ? (semQualityPoints / semCH) : 0;
  const prevCGPA = (currentStudent && currentStudent.cgpa) ? parseFloat(currentStudent.cgpa) : 3.25;
  const prevCH = (currentStudent && currentStudent.earned_credit_hours) ? parseFloat(currentStudent.earned_credit_hours) : 54;

  const totalCH = prevCH + semCH;
  const totalPoints = (prevCGPA * prevCH) + semQualityPoints;
  const projectedCGPA = totalCH > 0 ? (totalPoints / totalCH) : semSGPA;
  const diff = projectedCGPA - prevCGPA;

  const resArea = document.getElementById('whatif-result-area');
  if (resArea) resArea.classList.remove('hidden');

  const sgpaEl = document.getElementById('sim-sgpa-val');
  const prevEl = document.getElementById('sim-prev-cgpa');
  const newEl = document.getElementById('sim-new-cgpa');
  const advEl = document.getElementById('sim-ai-advice');

  if (sgpaEl) sgpaEl.innerText = semSGPA.toFixed(2);
  if (prevEl) prevEl.innerText = prevCGPA.toFixed(2);
  if (newEl) newEl.innerText = `${projectedCGPA.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff.toFixed(2)})`;
  if (advEl) {
    advEl.innerText = `Projected semester Quality Points: ${semQualityPoints.toFixed(1)} / Total Attempted CH: ${totalCH}. ${projectedCGPA >= 3.0 ? 'Your projected cumulative performance remains on track for Academic Honors.' : 'Ensure consistent focus on core high-credit courses to enhance your cumulative standing.'}`;
  }
};

window.handleSendAiMessage = async function (e) {
  if (e && e.preventDefault) e.preventDefault();
  const input = document.getElementById('ai-chat-input');
  const message = input ? input.value.trim() : '';
  if (!message) return;

  const messagesBox = document.getElementById('ai-chat-messages');
  if (!messagesBox) return;

  // Append user message
  messagesBox.innerHTML += `
    <div class="flex items-start justify-end gap-2">
      <div class="bg-sky-700 text-white p-3 rounded-xl rounded-tr-none max-w-[85%] leading-relaxed">
        ${escapeHtml(message)}
      </div>
    </div>
  `;

  if (input) input.value = '';
  messagesBox.scrollTop = messagesBox.scrollHeight;

  const typingId = `typing_${Date.now()}`;
  messagesBox.innerHTML += `
    <div id="${typingId}" class="flex items-start gap-2">
      <div class="w-7 h-7 rounded-full bg-sky-600 flex items-center justify-center text-white font-bold text-xs flex-shrink-0">AI</div>
      <div class="bg-slate-800 p-3 rounded-xl rounded-tl-none border border-slate-700 text-slate-400">
        Thinking...
      </div>
    </div>
  `;
  messagesBox.scrollTop = messagesBox.scrollHeight;

  try {
    const res = await fetch('/api/student/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message })
    });
    const data = await res.json();
    document.getElementById(typingId)?.remove();

    const answer = data.success ? data.answer : (data.error || 'Unable to process query');
    messagesBox.innerHTML += `
      <div class="flex items-start gap-2">
        <div class="w-7 h-7 rounded-full bg-sky-600 flex items-center justify-center text-white font-bold text-xs flex-shrink-0">AI</div>
        <div class="bg-slate-800 p-3 rounded-xl rounded-tl-none border border-slate-700 text-slate-200 max-w-[85%] leading-relaxed">
          ${formatMarkdown(answer)}
        </div>
      </div>
    `;
    messagesBox.scrollTop = messagesBox.scrollHeight;
  } catch (err) {
    document.getElementById(typingId)?.remove();
    messagesBox.innerHTML += `<div class="text-xs text-red-400 p-2">Error connecting to academic advisory service.</div>`;
  }
};

// ============================================================================
// LIFECYCLE & INITIALIZATION
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  checkSession();
  setupEventListeners();
});

function initTheme() {
  const savedTheme = localStorage.getItem('gtiu_theme') || 'dark';
  applyTheme(savedTheme);

  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const isDark = document.documentElement.classList.contains('dark');
      applyTheme(isDark ? 'light' : 'dark');
    });
  }
}

function applyTheme(theme) {
  const isLight = theme === 'light';
  if (isLight) {
    document.documentElement.classList.remove('dark');
    document.documentElement.classList.add('light');
    localStorage.setItem('gtiu_theme', 'light');
    updateThemeIcon('light');
  } else {
    document.documentElement.classList.remove('light');
    document.documentElement.classList.add('dark');
    localStorage.setItem('gtiu_theme', 'dark');
    updateThemeIcon('dark');
  }

  // Live update charts if currently opened
  const gridColor = isLight ? '#E2E8F0' : '#334155';
  const textColor = isLight ? '#475569' : '#94A3B8';
  [sgpaChartInstance, attendanceChartInstance].forEach(chart => {
    if (chart && chart.options && chart.options.scales) {
      try {
        if (chart.options.scales.y) {
          chart.options.scales.y.grid = chart.options.scales.y.grid || {};
          chart.options.scales.y.grid.color = gridColor;
          chart.options.scales.y.ticks = chart.options.scales.y.ticks || {};
          chart.options.scales.y.ticks.color = textColor;
        }
        if (chart.options.scales.x) {
          chart.options.scales.x.ticks = chart.options.scales.x.ticks || {};
          chart.options.scales.x.ticks.color = textColor;
        }
        if (chart.options.plugins && chart.options.plugins.legend) {
          chart.options.plugins.legend.labels = chart.options.plugins.legend.labels || {};
          chart.options.plugins.legend.labels.color = textColor;
        }
        chart.update();
      } catch (e) {
        // Safe ignore
      }
    }
  });
}
window.applyTheme = applyTheme;

function updateThemeIcon(theme) {
  const iconSpan = document.getElementById('theme-icon');
  const labelSpan = document.getElementById('theme-label');
  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (!iconSpan) return;

  if (theme === 'light') {
    // Current is Light mode -> Moon icon to switch to Dark
    iconSpan.innerHTML = `<svg class="w-4 h-4 text-amber-300" fill="currentColor" viewBox="0 0 20 20"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z"/></svg>`;
    if (labelSpan) labelSpan.innerText = 'Light';
    if (toggleBtn) toggleBtn.title = 'Active: Light Mode. Click to switch to Dark Mode.';
  } else {
    // Current is Dark mode -> Sun icon to switch to Light
    iconSpan.innerHTML = `<svg class="w-4 h-4 text-amber-400" fill="currentColor" viewBox="0 0 20 20"><path d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0zm-.464 4.95l.707.707a1 1 0 001.414-1.414l-.707-.707a1 1 0 00-1.414 1.414zm2.12-10.607a1 1 0 010 1.414l-.706.707a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 0zM17 11a1 1 0 100-2h-1a1 1 0 100 2h1zm-7 4a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM5.05 6.464A1 1 0 106.465 5.05l-.708-.707a1 1 0 00-1.414 1.414l.707.707zm1.414 8.486l-.707.707a1 1 0 01-1.414-1.414l.707-.707a1 1 0 011.414 1.414zM4 11a1 1 0 100-2H3a1 1 0 000 2h1z"/></svg>`;
    if (labelSpan) labelSpan.innerText = 'Dark';
    if (toggleBtn) toggleBtn.title = 'Active: Dark Mode. Click to switch to Light (Brightness) Mode.';
  }
}

async function checkSession() {
  try {
    const res = await fetch('/api/student/me', { cache: 'no-store' });
    const data = await res.json();

    if (data.authenticated && data.student) {
      currentStudent = data.student;
      showPortalApp();
      loadDashboard();
    } else {
      showLoginScreen(data.config?.optionalVerification);
    }
  } catch (err) {
    showLoginScreen();
  }
}

function showLoginScreen(optConfig) {
  const loginSection = document.getElementById('login-section');
  const portalSection = document.getElementById('portal-section');
  const userMenu = document.getElementById('user-profile-menu');

  if (loginSection) loginSection.classList.remove('hidden');
  if (portalSection) portalSection.classList.add('hidden');
  if (userMenu) userMenu.classList.add('hidden');

  const optContainer = document.getElementById('optional-verification-container');
  if (optContainer) {
    if (optConfig && optConfig.enabled) {
      optContainer.classList.remove('hidden');
      const lbl = document.getElementById('optional-field-label');
      if (lbl) lbl.innerText = optConfig.label || 'Security Verification';
    } else {
      optContainer.classList.add('hidden');
    }
  }
}

function showPortalApp() {
  const loginSection = document.getElementById('login-section');
  const portalSection = document.getElementById('portal-section');
  const userMenu = document.getElementById('user-profile-menu');

  if (loginSection) loginSection.classList.add('hidden');
  if (portalSection) portalSection.classList.remove('hidden');
  if (userMenu) userMenu.classList.remove('hidden');

  if (currentStudent) {
    const nameEl = document.getElementById('nav-student-name');
    const regEl = document.getElementById('nav-student-reg');
    if (nameEl) nameEl.innerText = currentStudent.name || 'Student';
    if (regEl) regEl.innerText = currentStudent.registration_no || '';

    // Immediately populate banner elements from currentStudent so fallback placeholders are never shown
    const bannerName = document.getElementById('banner-student-name');
    const bannerFather = document.getElementById('banner-father-name');
    const bannerReg = document.getElementById('banner-reg-no');
    const bannerClass = document.getElementById('banner-class');
    if (bannerName) bannerName.innerText = currentStudent.name || 'Student';
    if (bannerFather) bannerFather.innerText = currentStudent.father_name || '—';
    if (bannerReg) bannerReg.innerText = currentStudent.registration_no || '—';
    if (bannerClass) bannerClass.innerText = `${currentStudent.program_code || 'BSCS'} - Semester ${currentStudent.current_semester || 1}`;
  }
}

async function loadDashboard() {
  try {
    const res = await fetch('/api/student/dashboard', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const s = data.student;
    const nameEl = document.getElementById('banner-student-name');
    const fatherEl = document.getElementById('banner-father-name');
    const regEl = document.getElementById('banner-reg-no');
    const classEl = document.getElementById('banner-class');
    const cgpaEl = document.getElementById('banner-cgpa');
    const chEl = document.getElementById('banner-earned-ch');

    if (nameEl) nameEl.innerText = s.name || 'Student';
    if (fatherEl) fatherEl.innerText = s.father_name || '—';
    if (regEl) regEl.innerText = s.registration_no || '—';
    if (classEl) classEl.innerText = s.current_class || `${s.program_code} - Semester ${s.current_semester}`;
    if (cgpaEl) cgpaEl.innerText = Number(s.cgpa || 0).toFixed(2);
    if (chEl) chEl.innerText = `${s.earned_ch || 0} CH`;

    const t = data.tiles;
    if (t) {
      const resCount = document.getElementById('tile-results-count');
      const resSub = document.getElementById('tile-results-sub');
      const auditCount = document.getElementById('tile-audit-count');
      const auditSub = document.getElementById('tile-audit-sub');

      if (resCount) resCount.innerText = t.results.myResults.countText;
      if (resSub) resSub.innerText = t.results.myResults.subText;
      if (auditCount) auditCount.innerText = t.results.degreeAudit.countText;
      if (auditSub) auditSub.innerText = t.results.degreeAudit.subText;

      const coursesCount = document.getElementById('tile-courses-count');
      const coursesSub = document.getElementById('tile-courses-sub');
      const timeCount = document.getElementById('tile-timetable-count');
      const timeSub = document.getElementById('tile-timetable-sub');

      if (coursesCount) coursesCount.innerText = t.academics.registeredCourses.countText;
      if (coursesSub) coursesSub.innerText = t.academics.registeredCourses.subText;
      if (timeCount) timeCount.innerText = t.academics.timetable.countText;
      if (timeSub) timeSub.innerText = t.academics.timetable.subText;

      const attCount = document.getElementById('tile-attendance-count');
      const attSub = document.getElementById('tile-attendance-sub');
      const attContainer = document.getElementById('tile-attendance-container');
      const attBadge = document.getElementById('tile-attendance-badge');
      const transCount = document.getElementById('tile-transcript-count');
      const transSub = document.getElementById('tile-transcript-sub');
      const admitCount = document.getElementById('tile-admit-count');
      const admitSub = document.getElementById('tile-admit-sub');

      if (attCount) attCount.innerText = t.administration.attendance.countText;
      if (attSub) attSub.innerText = t.administration.attendance.subText;
      if (transCount && t.administration.transcript) transCount.innerText = t.administration.transcript.countText;
      if (transSub && t.administration.transcript) transSub.innerText = t.administration.transcript.subText;
      if (admitCount && t.administration.admitCard) admitCount.innerText = t.administration.admitCard.countText;
      if (admitSub && t.administration.admitCard) admitSub.innerText = t.administration.admitCard.subText;
      if (t.administration.attendance.isWarning) {
        if (attContainer) attContainer.classList.add('warning-tile');
        if (attBadge) attBadge.classList.remove('hidden');
      } else {
        if (attContainer) attContainer.classList.remove('warning-tile');
        if (attBadge) attBadge.classList.add('hidden');
      }

      const insCount = document.getElementById('tile-insights-count');
      const insSub = document.getElementById('tile-insights-sub');
      if (insCount) insCount.innerText = t.ai.insights.countText;
      if (insSub) insSub.innerText = t.ai.insights.subText;
    }
  } catch (err) {
    console.error('Error loading dashboard:', err);
  }
}

// ============================================================================
// VIEW LOADERS
// ============================================================================

window.__currentStudentResults = null;

window.loadFilteredSemesterResult = function () {
  const yearSelect = document.getElementById('result-filter-year');
  const sessionSelect = document.getElementById('result-filter-session');
  const outContainer = document.getElementById('filtered-result-container');
  if (!yearSelect || !sessionSelect || !outContainer) return;

  const yr = parseInt(yearSelect.value, 10);
  const sess = sessionSelect.value;
  const data = window.__currentStudentResults;

  if (!data || !data.semesters || data.semesters.length === 0) {
    outContainer.innerHTML = `
      <div class="p-6 rounded-xl bg-slate-800/40 border border-slate-700 text-center space-y-2">
        <div class="inline-flex p-3 rounded-full bg-amber-500/10 text-amber-400 mb-1">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        </div>
        <h4 class="text-sm font-bold text-slate-200">No Examination Records Found for ${escapeHtml(sess)} ${yr}</h4>
        <p class="text-xs text-slate-400 max-w-md mx-auto">Official grades for this semester have not been announced or gazetted yet. Examination results are published at the end of each academic term.</p>
      </div>
    `;
    return;
  }

  // Look for matching semester
  const match = data.semesters.find(s => Number(s.academic_year) === yr && String(s.term).toLowerCase() === sess.toLowerCase());

  if (!match) {
    outContainer.innerHTML = `
      <div class="p-6 rounded-xl bg-slate-800/40 border border-slate-700 text-center space-y-2">
        <div class="inline-flex p-3 rounded-full bg-amber-500/10 text-amber-400 mb-1">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        </div>
        <h4 class="text-sm font-bold text-slate-200">No Examination Records Found for ${escapeHtml(sess)} ${yr}</h4>
        <p class="text-xs text-slate-400 max-w-md mx-auto">No examination results recorded for this specific session. Please choose another completed academic session or view your cumulative summary below.</p>
      </div>
    `;
    return;
  }

  // Render the matching semester result card
  let semHtml = `
    <div class="rounded-xl border border-sky-500/40 overflow-hidden bg-slate-800/60 shadow-lg space-y-0">
      <div class="bg-gradient-to-r from-sky-950/90 to-slate-800 px-4 py-3 flex flex-wrap justify-between items-center gap-2 border-b border-sky-500/30">
        <div class="flex items-center gap-2">
          <span class="px-2.5 py-1 bg-sky-500 text-slate-950 font-bold text-xs rounded-lg">Semester ${match.semester_number}</span>
          <span class="font-bold text-white text-sm">${match.term} ${match.academic_year} Official Gazetted Result</span>
        </div>
        <div class="text-xs space-x-3 text-slate-300">
          <span>SGPA: <strong class="text-[#C89028] font-bold text-sm">${match.sgpa.toFixed(2)}</strong></span>
          <span>Earned CH: <strong class="text-emerald-300 font-bold">${match.earned_ch} / ${match.total_ch}</strong></span>
          <span>Percentage: <strong class="text-white">${match.percentage}%</strong></span>
        </div>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs text-slate-300">
          <thead class="bg-slate-900 text-slate-400 font-semibold border-b border-slate-700">
            <tr>
              <th class="py-2.5 px-3">Course Code</th>
              <th class="py-2.5 px-3">Course Title</th>
              <th class="py-2.5 px-2 text-center">CH</th>
              <th class="py-2.5 px-2 text-center">Assign</th>
              <th class="py-2.5 px-2 text-center">Quiz</th>
              <th class="py-2.5 px-2 text-center">Mid</th>
              <th class="py-2.5 px-2 text-center">Final</th>
              <th class="py-2.5 px-2 text-center">Total</th>
              <th class="py-2.5 px-2 text-center">%age</th>
              <th class="py-2.5 px-2 text-center">Grade</th>
              <th class="py-2.5 px-2 text-center">GP</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-700/50">
  `;

  match.courses.forEach(c => {
    const isF = c.grade === 'F';
    semHtml += `
      <tr class="hover:bg-slate-700/30">
        <td class="py-2 px-3 font-semibold text-[#C89028] font-mono">${escapeHtml(c.courseCode)}</td>
        <td class="py-2 px-3 font-medium text-slate-200">${escapeHtml(c.title)}</td>
        <td class="py-2 px-2 text-center text-slate-300">${c.creditHours}</td>
        <td class="py-2 px-2 text-center text-slate-400">${c.assignmentMarks}</td>
        <td class="py-2 px-2 text-center text-slate-400">${c.quizMarks}</td>
        <td class="py-2 px-2 text-center text-slate-400">${c.midMarks}</td>
        <td class="py-2 px-2 text-center text-slate-400">${c.finalMarks}</td>
        <td class="py-2 px-2 text-center font-bold text-white">${c.marksObtained} / ${c.totalMarks}</td>
        <td class="py-2 px-2 text-center font-semibold text-slate-200">${c.percentage}%</td>
        <td class="py-2 px-2 text-center font-bold ${isF ? 'text-red-400 bg-red-950/40 rounded' : 'text-[#C89028]'}">${escapeHtml(c.grade)}</td>
        <td class="py-2 px-2 text-center font-mono text-slate-300">${Number(c.gradePoint).toFixed(1)}</td>
      </tr>
    `;
  });

  semHtml += `</tbody></table></div></div>`;
  outContainer.innerHTML = semHtml;
};

async function loadResultsView(container) {
  try {
    const res = await fetch('/api/student/results');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    window.__currentStudentResults = data;

    const cgpa = data.overallStats?.cgpa ? data.overallStats.cgpa.toFixed(2) : '0.00';
    const earnedCH = data.overallStats?.earnedCH || 0;
    const overallPercentage = data.overallStats?.overallPercentage || 0;
    const completedCount = data.semesters?.length || 0;

    let html = `
      <div class="space-y-6">
        <!-- Top Stats Banner -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Current CGPA</span>
            <p class="text-2xl font-bold text-[#C89028]">${cgpa}</p>
          </div>
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Total Earned CH</span>
            <p class="text-2xl font-bold text-[#C89028]">${earnedCH} CH</p>
          </div>
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Overall Percentage</span>
            <p class="text-2xl font-bold text-amber-400">${overallPercentage}%</p>
          </div>
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Completed Semesters</span>
            <p class="text-2xl font-bold text-indigo-400">${completedCount}</p>
          </div>
        </div>

        <!-- Term Result Selector (Image 2 style) -->
        <div class="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4 shadow-xl">
          <div class="border-b border-slate-800 pb-2">
            <h4 class="text-sm font-bold text-white flex items-center gap-2">
              <svg class="w-4 h-4 text-[#C89028]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
              <span>Term Examination Result Lookup</span>
            </h4>
            <p class="text-xs text-slate-400 mt-0.5">Select Academic Year and Session Term to view official semester transcript</p>
          </div>

          <form id="result-term-form" onsubmit="event.preventDefault(); window.loadFilteredSemesterResult();" class="space-y-4">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg">
              <div>
                <label class="block text-xs font-semibold text-slate-300 mb-1.5">Year: <span class="text-[#C89028] font-bold">*</span></label>
                <select id="result-filter-year" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 transition shadow-inner">
                  ${(() => {
                    const maxYr = (window.GU_LIVE_TIME && window.GU_LIVE_TIME.getYear()) || new Date().getFullYear();
                    const opts = [];
                    for (let y = Math.max(maxYr, 2026); y >= 2022; y--) {
                      opts.push(`<option value="${y}">${y}</option>`);
                    }
                    return opts.join('');
                  })()}
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-300 mb-1.5">Session: <span class="text-[#C89028] font-bold">*</span></label>
                <select id="result-filter-session" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 transition shadow-inner">
                  <option value="Fall">Fall</option>
                  <option value="Spring">Spring</option>
                  <option value="Summer">Summer</option>
                </select>
              </div>
            </div>
            <div>
              <button type="submit" id="btn-load-result" class="px-6 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold transition shadow-md flex items-center gap-2 cursor-pointer">
                <span>Load</span>
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
              </button>
            </div>
          </form>

          <!-- Dynamic Output of Filtered Result -->
          <div id="filtered-result-container" class="pt-2"></div>
        </div>
    `;

    // If student has completed semesters, show chart and complete breakdown
    if (completedCount > 0) {
      html += `
        <div class="p-4 rounded-xl bg-slate-800/50 border border-slate-700">
          <h4 class="text-sm font-semibold text-slate-200 mb-3">Semester SGPA Progression</h4>
          <div class="h-56"><canvas id="sgpaChart"></canvas></div>
        </div>

        <div class="space-y-4">
          <h4 class="text-sm font-bold text-slate-200">Complete Academic History (${completedCount} Semesters)</h4>
      `;

      data.semesters.forEach(sem => {
        html += `
          <div class="rounded-xl border border-slate-700 overflow-hidden bg-slate-800/40">
            <div class="bg-slate-800 px-4 py-3 flex flex-wrap justify-between items-center gap-2 border-b border-slate-700">
              <span class="font-bold text-[#C89028]">Semester ${sem.semester_number} (${sem.term} ${sem.academic_year})</span>
              <div class="text-xs space-x-3 text-slate-300">
                <span>SGPA: <strong class="text-white">${sem.sgpa.toFixed(2)}</strong></span>
                <span>Earned CH: <strong class="text-white">${sem.earned_ch} / ${sem.total_ch}</strong></span>
                <span>Semester Marks: <strong class="text-white">${sem.percentage}%</strong></span>
              </div>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs text-slate-300">
                <thead class="bg-slate-900/60 text-slate-400 font-semibold border-b border-slate-700">
                  <tr>
                    <th class="py-2.5 px-3">Course Code</th>
                    <th class="py-2.5 px-3">Course Title</th>
                    <th class="py-2.5 px-2 text-center">CH</th>
                    <th class="py-2.5 px-2 text-center">Assign</th>
                    <th class="py-2.5 px-2 text-center">Quiz</th>
                    <th class="py-2.5 px-2 text-center">Mid</th>
                    <th class="py-2.5 px-2 text-center">Final</th>
                    <th class="py-2.5 px-2 text-center">Total</th>
                    <th class="py-2.5 px-2 text-center">%age</th>
                    <th class="py-2.5 px-2 text-center">Grade</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-700/50">
        `;

        sem.courses.forEach(c => {
          const isF = c.grade === 'F';
          html += `
            <tr class="hover:bg-slate-700/30">
              <td class="py-2 px-3 font-semibold text-slate-200">${escapeHtml(c.courseCode)}</td>
              <td class="py-2 px-3">${escapeHtml(c.title)}</td>
              <td class="py-2 px-2 text-center">${c.creditHours}</td>
              <td class="py-2 px-2 text-center text-slate-400">${c.assignmentMarks}</td>
              <td class="py-2 px-2 text-center text-slate-400">${c.quizMarks}</td>
              <td class="py-2 px-2 text-center text-slate-400">${c.midMarks}</td>
              <td class="py-2 px-2 text-center text-slate-400">${c.finalMarks}</td>
              <td class="py-2 px-2 text-center font-bold text-white">${c.marksObtained} / ${c.totalMarks}</td>
              <td class="py-2 px-2 text-center">${c.percentage}%</td>
              <td class="py-2 px-2 text-center font-bold ${isF ? 'text-red-500 bg-red-950/40 rounded' : 'text-[#C89028]'}">${escapeHtml(c.grade)}</td>
            </tr>
          `;
        });

        html += `</tbody></table></div></div>`;
      });
      html += `</div>`;
    } else {
      html += `
        <div class="p-6 rounded-xl bg-slate-800/40 border border-slate-700 text-center space-y-2">
          <p class="text-sm font-semibold text-slate-300">Current Academic Status: In Progress</p>
          <p class="text-xs text-slate-400">You are enrolled in your active semester coursework. Use the selector above to look up published term results or check your Registered Courses tile.</p>
        </div>
      `;
    }

    html += `</div>`;
    container.innerHTML = html;

    // Auto-select student's latest year/session in selector and trigger initial display
    const yearSelect = document.getElementById('result-filter-year');
    const sessionSelect = document.getElementById('result-filter-session');
    if (completedCount > 0 && data.semesters[completedCount - 1]) {
      const latest = data.semesters[completedCount - 1];
      if (yearSelect) yearSelect.value = String(latest.academic_year);
      if (sessionSelect) sessionSelect.value = latest.term;
      window.loadFilteredSemesterResult();
    } else if (data.student?.batchYear) {
      if (yearSelect) yearSelect.value = String(data.student.batchYear);
      if (sessionSelect) sessionSelect.value = 'Fall';
      window.loadFilteredSemesterResult();
    }

    // Render chart with safety
    try {
      if (typeof Chart !== 'undefined' && completedCount > 0) {
        const ctx = document.getElementById('sgpaChart')?.getContext('2d');
        if (ctx) {
          const isLight = document.documentElement.classList.contains('light');
          const gridColor = isLight ? '#E2E8F0' : '#334155';
          const textColor = isLight ? '#475569' : '#94A3B8';

          sgpaChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
              labels: data.chart.labels,
              datasets: [{
                label: 'SGPA',
                data: data.chart.data,
                backgroundColor: '#0B4A78',
                borderRadius: 6
              }]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              scales: {
                y: {
                  min: 0,
                  max: 4.0,
                  grid: { color: gridColor },
                  ticks: { color: textColor }
                },
                x: {
                  grid: { display: false },
                  ticks: { color: textColor }
                }
              },
              plugins: {
                legend: { display: false }
              }
            }
          });
        }
      }
    } catch (chartErr) {
      console.warn('SGPA Chart load skipped:', chartErr);
    }

  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load results: ${err.message}</div>`;
  }
}

async function loadAttendanceView(container) {
  try {
    const res = await fetch('/api/student/attendance', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.courses || data.courses.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold">No attendance sessions logged yet.</p>
          <p class="text-xs">Attendance records can be uploaded from the Administrator ERP.</p>
        </div>
      `;
      return;
    }

    currentAttendanceData = data;

    let html = `
      <div class="space-y-6">
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Overall Attendance</span>
            <p class="text-2xl font-bold ${data.overall.isAtRisk ? 'text-red-400' : 'text-[#C89028]'}">${data.overall.percentage}%</p>
          </div>
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Classes Attended</span>
            <p class="text-2xl font-bold text-[#C89028]">${data.overall.present} / ${data.overall.total}</p>
          </div>
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Absences Logged</span>
            <p class="text-2xl font-bold text-amber-400">${data.overall.absent}</p>
          </div>
          <div class="p-4 rounded-xl bg-slate-800/60 border border-slate-700">
            <span class="text-xs text-slate-400">Policy Threshold</span>
            <p class="text-2xl font-bold text-indigo-400">${data.overall.minimumAttendanceRequired}% Min</p>
          </div>
        </div>

        <div class="p-4 rounded-xl bg-slate-800/50 border border-slate-700">
          <h4 class="text-sm font-semibold text-slate-200 mb-3">Month-wise Attendance Trend</h4>
          <div class="h-48"><canvas id="attendanceChart"></canvas></div>
        </div>

        <div class="rounded-lg bg-slate-950/90 border border-slate-600/80 overflow-hidden shadow-lg">
          <div class="px-3 py-2 bg-slate-900 border-b border-slate-600/80 flex items-center justify-between">
            <h4 class="text-sm font-bold text-white tracking-wide">Attendance Summary</h4>
            <span class="text-[11px] text-slate-400">Select a course row to inspect daily attendance</span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs border-collapse" id="attendanceSummaryTable">
              <thead>
                <tr class="bg-black text-white border-b border-slate-600">
                  <th class="px-2.5 py-2 w-9 text-center border-r border-slate-700"></th>
                  <th class="px-3 py-2 font-bold whitespace-nowrap border-r border-slate-700">Course Code</th>
                  <th class="px-3 py-2 font-bold whitespace-nowrap border-r border-slate-700">Course Name</th>
                  <th class="px-3 py-2 font-bold whitespace-nowrap border-r border-slate-700">Class Type</th>
                  <th class="px-3 py-2 font-bold text-right whitespace-nowrap border-r border-slate-700">Present</th>
                  <th class="px-3 py-2 font-bold text-right whitespace-nowrap border-r border-slate-700">Absents</th>
                  <th class="px-3 py-2 font-bold text-right whitespace-nowrap border-r border-slate-700">Percentage (%)</th>
                  <th class="px-3 py-2 font-bold text-right whitespace-nowrap border-r border-slate-700">Net Att(%)</th>
                  <th class="px-3 py-2 font-bold whitespace-nowrap">Category</th>
                </tr>
              </thead>
              <tbody>
    `;

    data.courses.forEach((c, idx) => {
      const pctNum = Number(c.percentage) || 0;
      const netAttPct = c.net_percentage !== undefined
        ? Number(c.net_percentage)
        : (c.total > 0 ? Math.round(((c.present + (c.leave || 0)) / c.total) * 10000) / 100 : pctNum);
      const codeStr = String(c.course_code || '');
      const classTypeStr = String(c.class_type || 'BSCS');
      const categoryStr = String(c.category || ((/L$/i.test(codeStr) || /\blab\b/i.test(String(c.course_title || ''))) ? 'LAB' : 'LECT'));
      const isSelected = idx === 0;

      html += `
                <tr
                  id="att-summary-row-${idx}"
                  data-course-code="${escapeHtml(codeStr)}"
                  onclick="window.selectAttendanceSummaryCourse(${idx}, '${escapeHtml(codeStr).replace(/'/g, "\\'")}')"
                  class="cursor-pointer border-b border-slate-700/80 transition-colors ${isSelected ? 'bg-[#1a5282] text-white' : 'bg-slate-900/70 text-slate-200 hover:bg-slate-800/80'}"
                >
                  <td class="px-2.5 py-2 text-center border-r border-slate-700/80">
                    <input
                      type="radio"
                      name="attCourseRadio"
                      id="att-radio-${idx}"
                      ${isSelected ? 'checked' : ''}
                      aria-label="Select ${escapeHtml(codeStr)}"
                      class="accent-white cursor-pointer w-3.5 h-3.5 align-middle"
                    />
                  </td>
                  <td class="px-3 py-2 font-mono whitespace-nowrap border-r border-slate-700/80">${escapeHtml(codeStr)}</td>
                  <td class="px-3 py-2 whitespace-nowrap border-r border-slate-700/80">${escapeHtml(c.course_title || codeStr)}</td>
                  <td class="px-3 py-2 whitespace-nowrap border-r border-slate-700/80">${escapeHtml(classTypeStr)}</td>
                  <td class="px-3 py-2 text-right font-mono tabular-nums border-r border-slate-700/80">${c.present}</td>
                  <td class="px-3 py-2 text-right font-mono tabular-nums border-r border-slate-700/80">${c.absent}</td>
                  <td class="px-3 py-2 text-right font-mono tabular-nums border-r border-slate-700/80">${pctNum.toFixed(2)}</td>
                  <td class="px-3 py-2 text-right font-mono tabular-nums border-r border-slate-700/80">${netAttPct.toFixed(2)}</td>
                  <td class="px-3 py-2 font-semibold uppercase whitespace-nowrap">${escapeHtml(categoryStr)}</td>
                </tr>
      `;
    });

    html += `
              </tbody>
            </table>
          </div>
        </div>
    `;

    window.selectAttendanceSummaryCourse = function (selectedIdx, courseCode) {
      const rows = document.querySelectorAll('#attendanceSummaryTable tbody tr');
      rows.forEach((tr, i) => {
        const radio = document.getElementById(`att-radio-${i}`);
        if (i === selectedIdx) {
          tr.classList.remove('bg-slate-900/70', 'text-slate-200', 'hover:bg-slate-800/80');
          tr.classList.add('bg-[#1a5282]', 'text-white');
          if (radio) radio.checked = true;
        } else {
          tr.classList.remove('bg-[#1a5282]', 'text-white');
          tr.classList.add('bg-slate-900/70', 'text-slate-200', 'hover:bg-slate-800/80');
          if (radio) radio.checked = false;
        }
      });

      const logItems = document.querySelectorAll('#dailyAuditLogList [data-log-course]');
      logItems.forEach(el => {
        if (!courseCode || el.getAttribute('data-log-course') === courseCode) {
          el.classList.remove('hidden');
        } else {
          el.classList.add('hidden');
        }
      });

      const filterBadge = document.getElementById('dailyAuditCourseBadge');
      if (filterBadge) {
        filterBadge.textContent = courseCode ? `Showing: ${courseCode}` : 'Showing: All Courses';
      }
    };

    const initialCourseCode = data.courses[0] ? String(data.courses[0].course_code || '') : '';

    html += `
        <div class="p-4 rounded-xl bg-slate-800/40 border border-slate-700">
          <div class="flex flex-wrap justify-between items-center gap-2 mb-3">
            <div class="flex items-center gap-2">
              <h4 class="text-sm font-semibold text-slate-200">Daily Attendance Audit Log</h4>
              <span id="dailyAuditCourseBadge" class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[11px] font-semibold">${initialCourseCode ? `Showing: ${escapeHtml(initialCourseCode)}` : 'Showing: All Courses'}</span>
              <button type="button" onclick="window.selectAttendanceSummaryCourse(-1, '')" class="px-2 py-0.5 rounded bg-slate-700/70 hover:bg-slate-600 text-slate-200 text-[11px]">Show All</button>
            </div>
            <div class="flex items-center gap-1.5 text-[11px] font-bold">
              <span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">${data.overall.present} Present</span>
              <span class="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40">${data.overall.absent} Absent</span>
            </div>
          </div>
          <div id="dailyAuditLogList" class="max-h-72 overflow-y-auto divide-y divide-slate-700/50 text-xs">
    `;

    (data.calendarRecords || []).forEach(r => {
      let badge = '<span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold">Present</span>';
      if (r.status === 'absent') badge = '<span class="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40 font-bold">Absent</span>';
      if (r.status === 'leave') badge = '<span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold">Leave</span>';

      const dayMatch = String(r.remarks || '').match(/\(([A-Za-z]+)\)/);
      const dayTag = dayMatch ? ` <span class="text-slate-400 font-normal">(${escapeHtml(dayMatch[1])})</span>` : '';
      const isHiddenInit = initialCourseCode && String(r.course_code || '') !== initialCourseCode;

      html += `
        <div data-log-course="${escapeHtml(r.course_code || '')}" class="py-2 pr-2 flex justify-between items-center text-slate-300 ${isHiddenInit ? 'hidden' : ''}">
          <div>
            <span class="font-semibold text-slate-200">${escapeHtml(r.date)}</span>${dayTag}
            <span class="text-slate-400 ml-2">(${escapeHtml(r.course_code)})</span>
          </div>
          <div>${badge}</div>
        </div>
      `;
    });

    html += `</div></div></div>`;
    container.innerHTML = html;

    try {
      if (typeof Chart !== 'undefined') {
        const ctx = document.getElementById('attendanceChart')?.getContext('2d');
        if (ctx) {
          const isLight = document.documentElement.classList.contains('light');
          const gridColor = isLight ? '#E2E8F0' : '#334155';
          const textColor = isLight ? '#475569' : '#94A3B8';

          attendanceChartInstance = new Chart(ctx, {
            type: 'line',
            data: {
              labels: data.monthlyChart.labels,
              datasets: [{
                label: 'Attendance %',
                data: data.monthlyChart.data,
                borderColor: '#C89028',
                backgroundColor: 'rgba(59, 130, 246, 0.15)',
                fill: true,
                tension: 0.3
              }]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              scales: {
                y: {
                  min: 40,
                  max: 100,
                  grid: { color: gridColor },
                  ticks: { color: textColor }
                },
                x: {
                  grid: { display: false },
                  ticks: { color: textColor }
                }
              },
              plugins: {
                legend: { labels: { color: textColor } }
              }
            }
          });
        }
      }
    } catch (e) {
      console.warn('Attendance chart render skipped:', e);
    }

  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load attendance: ${err.message}</div>`;
  }
}

async function loadTranscriptView(container) {
  try {
    const res = await fetch('/api/student/transcript');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.semesters || data.semesters.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold text-slate-200">No examination results uploaded yet.</p>
          <p class="text-xs">Official interim transcript will appear automatically once Administration uploads semester marks.</p>
        </div>
      `;
      return;
    }

    let html = `
      <div class="space-y-6">
        <div class="flex justify-end gap-3 no-print">
          <button onclick="window.print()" class="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-semibold flex items-center gap-2">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/></svg>
            Print
          </button>
          <a href="/api/student/transcript/pdf" target="_blank" class="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold flex items-center gap-2">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
            Download Official PDF
          </a>
        </div>

        <div class="p-8 rounded-xl bg-white text-slate-900 shadow-xl border border-slate-300 font-sans printable-document">
          <div class="relative text-center border-b-2 border-slate-900 pb-4">
            <div class="flex flex-col sm:flex-row items-center justify-center gap-3">
              <img src="/images/logo.png?v=20261215_crest" alt="Ghani University Crest" class="h-14 w-14 object-contain shrink-0" />
              <div class="text-center sm:text-left">
                <h2 class="text-xl font-black text-[#003050] uppercase">${data.university.name}</h2>
                <p class="text-xs font-bold text-[#C89028]">OFFICE OF THE CONTROLLER OF EXAMINATIONS</p>
                <p class="text-[10px] text-slate-600">${data.university.city} | ${data.university.address}</p>
              </div>
            </div>
            <div class="mt-3 py-1 bg-[#003050] text-white font-bold text-xs uppercase tracking-wide">
              Official Interim Academic Transcript
            </div>
          </div>

          <div class="grid grid-cols-2 gap-4 my-4 p-3 bg-slate-100 rounded text-xs">
            <div>
              <p><strong class="text-[#003050]">Student Name:</strong> ${data.student.name.toUpperCase()}</p>
              <p><strong class="text-[#003050]">Father's Name:</strong> ${data.student.father_name.toUpperCase()}</p>
              <p><strong class="text-[#003050]">Registration No:</strong> ${data.student.registration_no}</p>
            </div>
            <div>
              <p><strong class="text-[#003050]">Program:</strong> ${data.student.program_name || data.student.program_code}</p>
              <p><strong class="text-[#003050]">Batch:</strong> ${data.student.batch}</p>
              <p><strong class="text-[#003050]">Status:</strong> ${data.student.status || 'Active / Regular'}</p>
            </div>
          </div>

          <div class="space-y-4">
    `;

    (data.semesters || []).forEach(sem => {
      html += `
        <div class="border border-slate-300 rounded overflow-hidden">
          <div class="bg-slate-800 text-white px-3 py-1 text-xs font-bold flex justify-between">
            <span>SEMESTER ${sem.semester_number}</span>
            <span>SGPA: ${sem.sgpa.toFixed(2)} | CGPA: ${sem.cgpa.toFixed(2)} | Earned CH: ${sem.earned_ch}</span>
          </div>
          <table class="w-full text-left text-[11px]">
            <thead class="bg-slate-200 font-bold border-b border-slate-300">
              <tr>
                <th class="py-1 px-2">Course Code</th>
                <th class="py-1 px-2">Course Title</th>
                <th class="py-1 px-1 text-center">CH</th>
                <th class="py-1 px-2 text-center">Marks</th>
                <th class="py-1 px-1 text-center">%age</th>
                <th class="py-1 px-1 text-center">Grade</th>
                <th class="py-1 px-1 text-center">Points</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
      `;

      sem.courses.forEach(c => {
        html += `
          <tr>
            <td class="py-1 px-2 font-semibold">${c.courseCode}</td>
            <td class="py-1 px-2">${c.title}</td>
            <td class="py-1 px-1 text-center">${c.creditHours}</td>
            <td class="py-1 px-2 text-center">${c.marksObtained} / ${c.totalMarks}</td>
            <td class="py-1 px-1 text-center">${c.percentage}%</td>
            <td class="py-1 px-1 text-center font-bold ${c.grade === 'F' ? 'text-red-600' : 'text-[#003050]'}">${c.grade}</td>
            <td class="py-1 px-1 text-center">${c.gradePoint.toFixed(2)}</td>
          </tr>
        `;
      });

      html += `</tbody></table></div>`;
    });

    html += `
          </div>

          <div class="mt-6 p-3 bg-[#003050] text-white rounded text-xs flex justify-between items-center font-bold">
            <span>Required CH: ${data.student.total_ch_required || 130}</span>
            <span>Cumulative Earned CH: ${data.overallStats.earnedCH}</span>
            <span>Overall %: ${data.overallStats.overallPercentage}%</span>
            <span class="text-sm text-amber-300">FINAL CGPA: ${data.overallStats.cgpa.toFixed(2)}</span>
          </div>

          <div class="mt-12 pt-6 border-t border-slate-300 grid grid-cols-2 text-center text-xs">
            <div><p class="font-bold border-t border-slate-400 pt-1 inline-block px-8">Prepared & Verified By</p></div>
            <div><p class="font-bold border-t border-slate-400 pt-1 inline-block px-8">Controller of Examinations</p></div>
          </div>
        </div>
      </div>
    `;

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load transcript: ${err.message}</div>`;
  }
}

window.filterStudentRegisteredCourses = function (semVal) {
  document.querySelectorAll('.reg-course-card').forEach(el => {
    const cSem = el.getAttribute('data-course-sem');
    el.style.display = (!semVal || semVal === 'all' || cSem === String(semVal)) ? '' : 'none';
  });
  document.querySelectorAll('.reg-sem-filter-btn').forEach(btn => {
    const active = btn.getAttribute('data-sem-btn') === String(semVal);
    btn.className = active
      ? 'reg-sem-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-[#0B4A78] text-white border border-[#C89028]/60 shadow transition'
      : 'reg-sem-filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700 hover:border-slate-500 transition';
  });
};

async function loadRegisteredCoursesView(container) {
  try {
    const res = await fetch('/api/student/registered-courses', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.courses || data.courses.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <div class="inline-flex p-3 rounded-full bg-sky-500/10 text-[#C89028] mb-1">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/></svg>
          </div>
          <p class="text-sm font-semibold text-slate-200">No active or graded courses uploaded yet.</p>
          <p class="text-xs text-slate-400">Once Administration uploads your semester marks/GPA or exam hall slip, all your courses automatically appear here.</p>
        </div>
      `;
      return;
    }

    const totalCH = data.courses.reduce((sum, c) => sum + (Number(c.credit_hours) || 3), 0);
    const semesters = Array.isArray(data.semesters) && data.semesters.length
      ? data.semesters
      : Array.from(new Set(data.courses.map(c => Number(c.semester_number) || 1))).sort((a, b) => b - a);

    let html = `
      <div class="space-y-4">
        <div class="flex flex-wrap justify-between items-center gap-3 p-4 bg-slate-800/80 rounded-xl border border-slate-700">
          <div>
            <h4 class="text-sm font-bold text-white flex items-center gap-2">
              <svg class="w-4 h-4 text-[#C89028]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              <span>Registered &amp; Completed Courses (${data.courses.length} Courses • Current Sem ${data.currentSemester || 1})</span>
            </h4>
            <p class="text-xs text-slate-400 mt-0.5">Synced automatically from your uploaded GPA Results, Academic Curriculum &amp; Exam Hall Slips</p>
          </div>
          <div class="flex items-center gap-2">
            <span class="px-3 py-1 bg-sky-500/20 text-[#C89028] font-bold text-xs rounded-lg border border-sky-500/30">
              ${data.courses.length} Courses
            </span>
            <span class="px-3 py-1 bg-emerald-500/20 text-emerald-300 font-bold text-xs rounded-lg border border-emerald-500/30">
              ${totalCH} Credit Hours
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button type="button" data-sem-btn="all" onclick="window.filterStudentRegisteredCourses('all')" class="reg-sem-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-[#0B4A78] text-white border border-[#C89028]/60 shadow transition">
            All Semesters (${data.courses.length})
          </button>
          ${semesters.map(sem => {
      const cnt = data.courses.filter(c => (Number(c.semester_number) || 1) === sem).length;
      return `<button type="button" data-sem-btn="${sem}" onclick="window.filterStudentRegisteredCourses(${sem})" class="reg-sem-filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700 hover:border-slate-500 transition">Sem ${sem} (${cnt})</button>`;
    }).join('')}
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
    `;

    data.courses.forEach(c => {
      const code = c.course_code || c.code || 'COURSE';
      const title = c.title || 'Subject Title';
      const ch = c.credit_hours || 3;
      const semNo = c.semester_number || 1;
      const teacher = c.teacher_name || 'Department Faculty';
      const dept = c.department || 'Department of Computer Science';
      const lec = c.lecture_hours || 3;
      const lab = c.lab_hours || 0;
      const hasGrade = c.grade && c.grade !== 'In Progress';
      const marksLabel = (c.marks_obtained !== undefined && c.marks_obtained !== null)
        ? `${c.marks_obtained}/${c.total_marks || 100}`
        : '';

      html += `
        <div class="reg-course-card p-4 rounded-xl bg-slate-800/50 border border-slate-700 hover:border-sky-500/60 transition space-y-3" data-course-sem="${semNo}">
          <div class="flex justify-between items-start gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-1 text-xs font-bold font-mono bg-sky-500/20 text-[#C89028] rounded-lg border border-sky-500/30">${escapeHtml(code)}</span>
              <span class="px-2 py-0.5 text-[11px] font-bold bg-slate-700/80 text-sky-300 rounded">Sem ${semNo}</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${hasGrade
          ? `<span class="px-2 py-0.5 text-xs font-bold bg-emerald-500/20 text-emerald-300 rounded border border-emerald-500/30">Grade ${escapeHtml(c.grade)}</span>`
          : `<span class="px-2 py-0.5 text-[11px] font-bold bg-amber-500/20 text-amber-300 rounded border border-amber-500/30">${escapeHtml(c.source_type || 'Active')}</span>`}
              <span class="px-2 py-0.5 text-xs font-semibold bg-slate-700 text-slate-200 rounded">${ch} CH</span>
            </div>
          </div>
          <div>
            <h4 class="font-bold text-white text-sm leading-snug">${escapeHtml(title)}</h4>
            <p class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(dept)}</p>
          </div>
          <div class="pt-2 border-t border-slate-700/60 text-xs text-slate-400 space-y-1">
            ${hasGrade ? `
              <div class="flex justify-between">
                <span>Result / Score:</span>
                <strong class="text-emerald-300 font-mono">${escapeHtml(marksLabel || '-')} (${c.grade_point !== undefined ? Number(c.grade_point).toFixed(2) + ' GP' : ''})</strong>
              </div>
            ` : `
              <div class="flex justify-between">
                <span>Status:</span>
                <strong class="text-amber-300">${escapeHtml(c.source_type || 'Registered')}</strong>
              </div>
            `}
            <div class="flex justify-between">
              <span>Instructor / Dept:</span>
              <strong class="text-slate-200">${escapeHtml(teacher)}</strong>
            </div>
            <div class="flex justify-between">
              <span>Schedule Hours:</span>
              <span class="text-slate-300 font-medium">${lec}h Lecture ${lab > 0 ? `+ ${lab}h Lab` : ''}</span>
            </div>
          </div>
        </div>
      `;
    });

    html += `</div></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load courses: ${escapeHtml(err.message)}</div>`;
  }
}

function formatSqlTime12h(t) {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(t || '').trim();
  let h = parseInt(m[1], 10);
  const ap = h >= 12 ? 'PM' : 'AM';
  if (h === 0) h = 12;
  else if (h > 12) h -= 12;
  return `${String(h).padStart(2, '0')}:${m[2]} ${ap}`;
}

let currentTimetableState = {
  data: null,
  selectedDay: 'all',
  viewMode: 'cards'
};

window.setStudentTimetableDay = function(dayKey) {
  currentTimetableState.selectedDay = dayKey || 'all';
  renderTimetableContent();
};

window.setStudentTimetableMode = function(mode) {
  currentTimetableState.viewMode = mode === 'matrix' ? 'matrix' : 'cards';
  renderTimetableContent();
};

function renderTimetableContent() {
  const container = currentTimetableState.container;
  const data = currentTimetableState.data;
  if (!container || !data) return;

  const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const byDay = new Map();
  dayOrder.forEach(d => byDay.set(d, []));
  (data.weeklySchedule || []).forEach(slot => {
    const d = slot.day_of_week || 'Monday';
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(slot);
  });
  const activeDays = Array.from(byDay.entries()).filter(([, arr]) => arr.length > 0);
  const selectedDay = currentTimetableState.selectedDay;
  const viewMode = currentTimetableState.viewMode;

  const visibleDays = selectedDay === 'all'
    ? activeDays
    : activeDays.filter(([d]) => d === selectedDay);

  let html = `
    <div class="space-y-4">
      <div class="p-4 rounded-xl bg-slate-800/80 border border-[#E6B956]/40 flex flex-wrap justify-between items-center gap-3">
        <div>
          <h4 class="font-bold text-[#E6B956]">Today is ${escapeHtml(data.currentDay)} • ${escapeHtml(data.programCode || 'BSCS')} Semester ${escapeHtml(String(data.semesterNumber || ''))}${data.batch ? ` • Batch ${escapeHtml(String(data.batch))}` : ''}</h4>
          <p class="text-xs text-slate-300 mt-0.5">${data.todayEventsCount} scheduled lecture/lab(s) today • ${data.weeklySchedule.length} total weekly slots</p>
        </div>
        <div class="flex flex-wrap items-center gap-2 no-print">
          <button type="button" onclick="window.setStudentTimetableMode('cards')" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${viewMode === 'cards' ? 'bg-[#1B2C46] text-white border-[#E6B956]/70' : 'bg-slate-800 text-slate-300 border-slate-700'}">
            Daily Cards
          </button>
          <button type="button" onclick="window.setStudentTimetableMode('matrix')" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${viewMode === 'matrix' ? 'bg-[#621E2B] text-white border-[#E6B956]/70' : 'bg-slate-800 text-slate-300 border-slate-700'}">
            Weekly Matrix
          </button>
          <button type="button" onclick="window.print()" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">
            🖨️ Print
          </button>
        </div>
      </div>

      ${viewMode === 'cards' ? `
        <div class="flex flex-wrap items-center gap-1.5 no-print">
          <button type="button" onclick="window.setStudentTimetableDay('all')" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${selectedDay === 'all' ? 'bg-[#1B2C46] text-white border-[#E6B956]/70' : 'bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-500'}">
            All Week (${data.weeklySchedule.length})
          </button>
          ${activeDays.map(([day, slots]) => {
            const isToday = day === data.currentDay;
            const isActive = selectedDay === day;
            return `
              <button type="button" onclick="window.setStudentTimetableDay('${escapeHtml(day)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${isActive ? 'bg-[#621E2B] text-white border-[#E6B956]/70' : 'bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-500'}">
                ${escapeHtml(day.slice(0, 3))}${isToday ? ' ★' : ''} (${slots.length})
              </button>
            `;
          }).join('')}
        </div>
      ` : ''}
  `;

  if (viewMode === 'matrix') {
    const timeKeySet = new Map();
    data.weeklySchedule.forEach(s => {
      const k = `${s.start_time || ''}|${s.end_time || ''}`;
      if (!timeKeySet.has(k)) {
        const st = s.start_time ? formatSqlTime12h(s.start_time) : '';
        const en = s.end_time ? formatSqlTime12h(s.end_time) : '';
        timeKeySet.set(k, {
          sortKey: String(s.start_time || '09:00:00'),
          label: st && en ? `${st} – ${en}` : (st || s.time_slot || 'TBA')
        });
      }
    });
    const sortedSlots = Array.from(timeKeySet.entries()).sort((a, b) => a[1].sortKey.localeCompare(b[1].sortKey));

    html += `
      <div class="rounded-xl border border-slate-700 overflow-x-auto bg-slate-800/40 printable-document">
        <table class="timetable-matrix-table w-full text-left text-xs text-slate-300">
          <thead class="bg-slate-900 text-slate-300 font-bold border-b border-slate-700">
            <tr>
              <th class="py-2.5 px-3">Time Slot</th>
              ${activeDays.map(([day]) => `<th class="py-2.5 px-3 ${day === data.currentDay ? 'text-[#E6B956]' : ''}">${escapeHtml(day)}${day === data.currentDay ? ' (Today)' : ''}</th>`).join('')}
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-700/60">
            ${sortedSlots.map(([tKey, meta]) => `
              <tr>
                <td class="py-3 px-3 font-bold text-[#E6B956] whitespace-nowrap">${escapeHtml(meta.label)}</td>
                ${activeDays.map(([day, slots]) => {
                  const hit = slots.find(s => `${s.start_time || ''}|${s.end_time || ''}` === tKey);
                  if (!hit) return `<td class="py-3 px-3 text-slate-500 text-[11px] italic">Free / Self-Study</td>`;
                  return `
                    <td class="py-2.5 px-3">
                      <div class="p-2 rounded-lg bg-slate-900 border border-slate-700/70 space-y-0.5">
                        <div class="font-mono font-bold text-[#E6B956] text-[11px]">${escapeHtml(hit.course_code || '')}</div>
                        <div class="font-semibold text-white text-xs leading-snug">${escapeHtml(hit.course_title || '')}</div>
                        <div class="text-[11px] text-emerald-300 font-semibold">${escapeHtml(hit.room || 'TBA')}</div>
                        <div class="text-[10px] text-slate-400">${escapeHtml(hit.teacher_name || '')}</div>
                      </div>
                    </td>
                  `;
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else {
    html += `
      <div class="grid grid-cols-1 md:grid-cols-2 ${selectedDay === 'all' ? 'lg:grid-cols-3' : ''} gap-4 printable-document">
        ${visibleDays.length === 0
          ? `<div class="col-span-full p-6 text-center text-slate-400 text-xs">No classes scheduled for ${escapeHtml(selectedDay)}.</div>`
          : visibleDays.map(([day, slots]) => {
              const isToday = day === data.currentDay;
              return `
                <div class="p-4 rounded-xl bg-slate-800/50 border ${isToday ? 'border-[#E6B956] shadow-lg' : 'border-slate-700'} space-y-3">
                  <div class="flex justify-between items-center pb-2 border-b border-slate-700/70">
                    <span class="text-sm font-black ${isToday ? 'text-[#E6B956]' : 'text-white'}">${escapeHtml(day)}${isToday ? ' (Today)' : ''}</span>
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200">${slots.length} Slot${slots.length > 1 ? 's' : ''}</span>
                  </div>
                  <div class="space-y-2.5">
                    ${slots.map(s => {
                      const st = s.start_time ? formatSqlTime12h(s.start_time) : '';
                      const en = s.end_time ? formatSqlTime12h(s.end_time) : '';
                      const timeStr = st && en ? `${st} – ${en}` : (st || s.time_slot || 'TBA');
                      return `
                        <div class="p-3 rounded-lg bg-slate-900 border border-slate-700/70 space-y-1 text-xs">
                          <div class="flex justify-between items-center gap-2">
                            <span class="font-mono font-bold text-[#E6B956]">${escapeHtml(s.course_code || '')}</span>
                            <span class="text-[11px] font-semibold text-sky-300">${escapeHtml(timeStr)}</span>
                          </div>
                          <p class="font-bold text-white leading-snug">${escapeHtml(s.course_title || '')}</p>
                          <div class="flex justify-between items-center text-[11px] text-slate-400 pt-0.5">
                            <span>${escapeHtml(s.teacher_name || 'Faculty')}</span>
                            <span class="font-semibold text-emerald-300">${escapeHtml(s.room || 'TBA')}</span>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
      </div>
    `;
  }

  html += `</div>`;
  container.innerHTML = html;
}

async function loadTimetableView(container) {
  try {
    const res = await fetch('/api/student/timetable', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.weeklySchedule || data.weeklySchedule.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs">Timetable has not yet been uploaded by Administration${data.batch ? ` for Batch ${escapeHtml(String(data.batch))} (Semester ${escapeHtml(String(data.semesterNumber || ''))})` : ''}.</div>`;
      return;
    }

    currentTimetableState = {
      container,
      data,
      selectedDay: 'all',
      viewMode: 'cards'
    };
    renderTimetableContent();
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load timetable: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadDegreeAuditView(container) {
  try {
    const res = await fetch('/api/student/degree-audit');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const a = data.audit;

    let html = `
      <div class="space-y-6">
        <div class="p-5 rounded-xl bg-slate-800/50 border border-slate-700 space-y-3">
          <div class="flex justify-between items-center text-xs">
            <span class="font-bold text-slate-200">Degree Completion Progress</span>
            <span class="font-bold text-[#C89028]">${a.progressPct}% Complete</span>
          </div>
          <div class="w-full bg-slate-700 rounded-full h-3 overflow-hidden">
            <div class="h-3 rounded-full bg-gradient-to-r from-sky-500 to-emerald-400" style="width: ${a.progressPct}%"></div>
          </div>
          <div class="flex justify-between text-xs text-slate-400 pt-1">
            <span>Earned: <strong>${a.earnedCH} CH</strong></span>
            <span>Remaining: <strong>${a.remainingCH} CH</strong></span>
            <span>Required: <strong>${a.totalRequiredCH} CH</strong></span>
          </div>
        </div>

        <div class="space-y-3">
          <h4 class="text-sm font-semibold text-slate-200">Completed Courses (${a.completedCourses.length})</h4>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
    `;

    if (a.completedCourses.length === 0) {
      html += `<div class="col-span-full p-4 rounded-lg bg-slate-800/40 border border-slate-700 text-slate-400 text-center">No completed courses recorded yet. Degree audit updates after Administration uploads results.</div>`;
    }

    a.completedCourses.forEach(c => {
      html += `
        <div class="p-2.5 rounded-lg bg-slate-800/40 border border-slate-700 flex justify-between items-center">
          <div>
            <span class="font-bold text-slate-200">${c.code}</span>
            <span class="text-slate-400 ml-1">${c.title}</span>
          </div>
          <span class="px-2 py-0.5 bg-emerald-500/20 text-[#C89028] rounded font-bold">${c.grade} (${c.creditHours} CH)</span>
        </div>
      `;
    });

    html += `</div></div></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load degree audit: ${err.message}</div>`;
  }
}

async function loadPersonalDetailsView(container) {
  try {
    const res = await fetch('/api/student/personal-details');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const p = data.profile;
    container.innerHTML = `
      <div class="p-6 rounded-2xl bg-slate-900/80 border border-slate-700/80 space-y-6 text-xs">
        <div class="flex items-center justify-between pb-4 border-b border-slate-800">
          <div>
            <h4 class="text-base font-bold text-white flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>${escapeHtml(p.name)}</span>
            </h4>
            <p class="text-xs text-slate-400 mt-0.5 font-mono text-[#C89028] font-semibold">${escapeHtml(p.registration_no)}</p>
          </div>
          <span class="px-3 py-1 rounded-lg text-xs font-bold ${p.status === 'Active' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-slate-700 text-slate-300'}">
            ${escapeHtml(p.status || 'Active')}
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Full Name</span>
            <p class="text-sm font-bold text-white">${escapeHtml(p.name)}</p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Father's Name</span>
            <p class="text-sm font-bold text-white">${escapeHtml(p.father_name)}</p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Registration Number</span>
            <p class="text-sm font-bold text-[#C89028] font-mono">${escapeHtml(p.registration_no)}</p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Student Contact Number</span>
            <p class="text-sm font-bold text-[#C89028] font-mono flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-[#C89028]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"/></svg>
              <span>${escapeHtml(p.phone || 'N/A')}</span>
            </p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Father's Contact Number</span>
            <p class="text-sm font-bold text-emerald-300 font-mono flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-[#C89028]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"/></svg>
              <span>${escapeHtml(p.father_phone || 'N/A')}</span>
            </p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Student Email / Gmail</span>
            <p class="text-sm font-bold text-amber-300 font-mono flex items-center gap-1.5 break-all">
              <svg class="w-3.5 h-3.5 text-amber-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>
              <span>${escapeHtml(p.email || 'N/A')}</span>
            </p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Academic Program</span>
            <p class="text-sm font-bold text-white">${escapeHtml(p.program_name || 'BS Computer Science')} (${escapeHtml(p.program_code || 'BSCS')})</p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Batch / Intake</span>
            <p class="text-sm font-bold text-white">Batch ${escapeHtml(p.batch || '')}</p>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-1">
            <span class="text-[11px] font-medium text-slate-400">Current Semester</span>
            <p class="text-sm font-bold text-[#C89028]">Semester ${p.current_semester || 1}</p>
          </div>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load profile: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadAdmitCardView(container) {
  try {
    const res = await fetch('/api/student/admit-card');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.issued || !data.examSchedule || data.examSchedule.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold text-slate-200">Examination Admit Card Not Issued Yet</p>
          <p class="text-xs">No exam hall slip or date sheet has been uploaded by Administration yet.</p>
        </div>
      `;
      return;
    }

    let html = `
      <div class="space-y-6">
        <div class="flex justify-end gap-3 no-print">
          <button onclick="window.print()" class="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-semibold flex items-center gap-2">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/></svg>
            Print
          </button>
          <a href="/api/student/admit-card/pdf" target="_blank" class="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold flex items-center gap-2">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
            Download Admit Card PDF
          </a>
        </div>

        <div class="p-6 sm:p-8 rounded-xl bg-white text-slate-900 shadow-xl border border-slate-300 font-sans printable-document">
          <div class="border-b-2 border-[#003050] pb-3 flex flex-col sm:flex-row items-center justify-center gap-3">
            <img src="/images/logo.png?v=20261215_crest" alt="Ghani University Crest" class="h-14 w-14 object-contain shrink-0" />
            <div class="text-center sm:text-left">
              <h2 class="text-xl font-black text-[#003050] uppercase">Ghani University</h2>
              <p class="text-xs font-bold text-[#B88010] tracking-wide">CONTROLLER OF EXAMINATIONS - OFFICIAL EXAM HALL SLIP</p>
              <p class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(data.examCenter || 'Sheikhupura Campus - Examination Hall')}</p>
            </div>
          </div>

          <div class="flex flex-wrap sm:flex-nowrap justify-between items-start gap-4 my-4 p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            <div class="space-y-1.5">
              <p><strong class="text-[#003050]">Candidate:</strong> ${escapeHtml(String(data.student.name || '').toUpperCase())}</p>
              <p><strong class="text-[#003050]">Father's Name:</strong> ${escapeHtml(String(data.student.father_name || '').toUpperCase())}</p>
              <p><strong class="text-[#003050]">Registration No:</strong> <span class="font-mono font-bold">${escapeHtml(data.student.registration_no || '')}</span>${data.student.roll_number && String(data.student.roll_number) !== String(data.student.registration_no) ? ` &nbsp;|&nbsp; <strong class="text-[#003050]">Roll No:</strong> <span class="font-mono font-bold">${escapeHtml(data.student.roll_number)}</span>` : ''}</p>
              <p><strong class="text-[#003050]">Program:</strong> ${escapeHtml(data.student.program_code || 'BSCS')} (Batch ${escapeHtml(String(data.student.batch || ''))}) &nbsp;|&nbsp; <strong class="text-[#003050]">Semester:</strong> ${escapeHtml(String(data.student.current_semester || 1))}</p>
              <p><strong class="text-[#003050]">Exam Venue:</strong> ${escapeHtml(data.examCenter || 'Sheikhupura Campus - Examination Hall')}</p>
            </div>
            <div class="w-24 h-28 border-2 border-dashed border-slate-400 bg-slate-100 flex flex-col items-center justify-center text-[10px] text-slate-500 text-center p-1 shrink-0">
              <span>PHOTO</span>
              <span>(Passport Photo)</span>
            </div>
          </div>

          <div class="mt-4 border border-slate-300 rounded-lg overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="bg-[#003050] text-white font-bold">
                <tr>
                  <th class="py-2.5 px-3">Code</th>
                  <th class="py-2.5 px-3">Course Title</th>
                  <th class="py-2.5 px-3">Date</th>
                  <th class="py-2.5 px-3">Day</th>
                  <th class="py-2.5 px-3">Time</th>
                  <th class="py-2.5 px-3">Room / Venue</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200">
      `;

    (data.examSchedule || []).forEach(item => {
      const startRaw = item.start_time ? String(item.start_time).trim() : '';
      const endRaw = item.end_time ? String(item.end_time).trim() : '';
      const timeDisplay = endRaw
        ? `${startRaw.slice(0, 5)} - ${endRaw.slice(0, 5)}`
        : (startRaw || 'TBA');
      const roomDisplay = item.room || data.examCenter || 'Examination Hall';
      html += `
          <tr class="hover:bg-slate-50">
            <td class="py-2 px-3 font-bold text-[#003050] font-mono">${escapeHtml(item.course_code || '')}</td>
            <td class="py-2 px-3">${escapeHtml(item.course_title || '')}</td>
            <td class="py-2 px-3 whitespace-nowrap">${escapeHtml(String(item.exam_date || 'TBA'))}</td>
            <td class="py-2 px-3">${escapeHtml(item.day_of_week || '—')}</td>
            <td class="py-2 px-3 whitespace-nowrap">${escapeHtml(timeDisplay)}</td>
            <td class="py-2 px-3 font-semibold text-[#003050]">${escapeHtml(roomDisplay)}</td>
          </tr>
        `;
    });

    html += `</tbody></table></div></div></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load admit card: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadAcademicCalendarView(container) {
  try {
    const res = await fetch('/api/student/academic-calendar');
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Failed to load calendar');

    if (!data.hasCalendar || (!data.events?.length && !data.rawText)) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold text-slate-200">No Academic Calendar Uploaded Yet</p>
          <p class="text-xs">Official academic dates will only appear here when uploaded from the Administrator Portal.</p>
        </div>
      `;
      return;
    }

    if (data.events && data.events.length > 0) {
      const cols = data.columns && data.columns.length
        ? data.columns
        : Object.keys(data.events[0]).filter(k => !['flags', 'needsReview', 'hasErrors', 'student_id', '_row_index', 'confidence'].includes(k))
          .map(k => ({ key: k, label: k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) }));
      container.innerHTML = `
        <div class="space-y-4">
          <div class="p-3 rounded-xl bg-slate-800/60 border border-slate-700 text-xs text-slate-300 flex justify-between items-center">
            <span class="font-bold text-[#C89028]">Official Uploaded Schedule: ${escapeHtml(data.sourceTitle || 'Academic Calendar')}</span>
            <span>${data.events.length} item(s)</span>
          </div>
          <div class="rounded-xl border border-slate-700 overflow-x-auto bg-slate-800/40">
            <table class="w-full text-left text-xs text-slate-300">
              <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
                <tr>${cols.map(c => `<th class="py-2.5 px-3">${escapeHtml(c.label)}</th>`).join('')}</tr>
              </thead>
              <tbody class="divide-y divide-slate-700/60">
                ${data.events.map(ev => `<tr class="hover:bg-slate-800/40">${cols.map(c => `<td class="py-2 px-3">${escapeHtml(String(ev[c.key] ?? ''))}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="space-y-3">
        <div class="p-3 rounded-xl bg-slate-800/60 border border-slate-700 text-xs font-bold text-[#C89028]">
          ${escapeHtml(data.sourceTitle || 'Uploaded Academic Notice / Calendar')}
        </div>
        <pre class="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 whitespace-pre-wrap max-h-96 overflow-y-auto">${escapeHtml(data.rawText || '')}</pre>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load academic calendar: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadAiInsightsView(container) {
  try {
    const res = await fetch('/api/student/ai/insights');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const ins = data.insights;

    let html = `
      <div class="space-y-6">
        <div class="p-5 rounded-xl bg-gradient-to-r from-sky-950/60 to-indigo-950/40 border border-sky-500/30 space-y-3">
          <div class="flex justify-between items-center">
            <span class="text-xs font-bold text-[#C89028]">Executive Academic Assessment</span>
            <span class="px-3 py-1 text-xs font-bold rounded-full bg-sky-500/20 text-[#C89028] border border-sky-500/40">${ins.status_badge || 'Good Standing'}</span>
          </div>
          <p class="text-sm text-slate-200 leading-relaxed">${ins.summary}</p>
        </div>

        <div class="p-5 rounded-xl bg-slate-800/50 border border-slate-700 space-y-3">
          <h4 class="text-xs font-bold text-slate-300 uppercase tracking-wider">Tailored Academic Recommendations</h4>
          <ul class="space-y-2 text-xs text-slate-300">
    `;

    (ins.suggestions || []).forEach(tip => {
      html += `
        <li class="flex items-start gap-2">
          <span class="text-[#C89028] font-bold mt-0.5">•</span>
          <span>${tip}</span>
        </li>
      `;
    });

    html += `</ul></div></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load insights: ${err.message}</div>`;
  }
}

function loadWhatIfView(container) {
  container.innerHTML = `
    <div class="space-y-6">
      <p class="text-xs text-slate-400">
        Choose hypothetical courses and your target letter grades to simulate your future SGPA and projected CGPA.
        Projected SGPA and cumulative CGPA are calculated using the official Higher Education Commission (HEC) Quality Points &amp; Grading Formula.
      </p>

      <div class="space-y-3 bg-slate-800/40 p-4 rounded-xl border border-slate-700">
        <h4 class="text-xs font-bold text-slate-200">Simulate Upcoming Semester Courses</h4>
        <div id="whatif-courses-list" class="space-y-2">
          <div class="grid grid-cols-12 gap-2 text-xs">
            <input type="text" value="CS401 - Operating Systems" readonly class="col-span-6 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5" />
            <input type="number" value="4" readonly class="col-span-2 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5 text-center" />
            <select class="sim-grade col-span-4 bg-slate-800 text-white border border-slate-700 rounded px-2 py-1.5" data-ch="4" data-code="CS401">
              <option value="A">Grade A (4.00)</option>
              <option value="A-">Grade A- (3.67)</option>
              <option value="B+">Grade B+ (3.33)</option>
              <option value="B" selected>Grade B (3.00)</option>
              <option value="C">Grade C (2.00)</option>
              <option value="F">Grade F (0.00)</option>
            </select>
          </div>
          <div class="grid grid-cols-12 gap-2 text-xs">
            <input type="text" value="CS402 - Analysis of Algorithms" readonly class="col-span-6 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5" />
            <input type="number" value="3" readonly class="col-span-2 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5 text-center" />
            <select class="sim-grade col-span-4 bg-slate-800 text-white border border-slate-700 rounded px-2 py-1.5" data-ch="3" data-code="CS402">
              <option value="A" selected>Grade A (4.00)</option>
              <option value="A-">Grade A- (3.67)</option>
              <option value="B+">Grade B+ (3.33)</option>
              <option value="B">Grade B (3.00)</option>
              <option value="C">Grade C (2.00)</option>
              <option value="F">Grade F (0.00)</option>
            </select>
          </div>
          <div class="grid grid-cols-12 gap-2 text-xs">
            <input type="text" value="CS403 - Computer Networks" readonly class="col-span-6 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5" />
            <input type="number" value="4" readonly class="col-span-2 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5 text-center" />
            <select class="sim-grade col-span-4 bg-slate-800 text-white border border-slate-700 rounded px-2 py-1.5" data-ch="4" data-code="CS403">
              <option value="A">Grade A (4.00)</option>
              <option value="A-">Grade A- (3.67)</option>
              <option value="B+" selected>Grade B+ (3.33)</option>
              <option value="B">Grade B (3.00)</option>
              <option value="C">Grade C (2.00)</option>
              <option value="F">Grade F (0.00)</option>
            </select>
          </div>
          <div class="grid grid-cols-12 gap-2 text-xs">
            <input type="text" value="CS404 - Mobile Application Development" readonly class="col-span-6 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5" />
            <input type="number" value="3" readonly class="col-span-2 bg-slate-800 text-slate-300 border border-slate-700 rounded px-2 py-1.5 text-center" />
            <select class="sim-grade col-span-4 bg-slate-800 text-white border border-slate-700 rounded px-2 py-1.5" data-ch="3" data-code="CS404">
              <option value="A" selected>Grade A (4.00)</option>
              <option value="A-">Grade A- (3.67)</option>
              <option value="B+">Grade B+ (3.33)</option>
              <option value="B">Grade B (3.00)</option>
              <option value="C">Grade C (2.00)</option>
              <option value="F">Grade F (0.00)</option>
            </select>
          </div>
        </div>

        <button onclick="window.runWhatIfSimulation()" class="w-full mt-3 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold transition">
          Calculate Target CGPA
        </button>
      </div>

      <div id="whatif-result-area" class="hidden space-y-4">
        <div class="grid grid-cols-3 gap-3 text-center">
          <div class="p-3 rounded-lg bg-slate-800 border border-slate-700">
            <span class="text-[10px] text-slate-400">Simulated SGPA</span>
            <p id="sim-sgpa-val" class="text-xl font-bold text-[#C89028]">0.00</p>
          </div>
          <div class="p-3 rounded-lg bg-slate-800 border border-slate-700">
            <span class="text-[10px] text-slate-400">Previous CGPA</span>
            <p id="sim-prev-cgpa" class="text-xl font-bold text-slate-300">0.00</p>
          </div>
          <div class="p-3 rounded-lg bg-slate-800 border border-slate-700">
            <span class="text-[10px] text-slate-400">Projected New CGPA</span>
            <p id="sim-new-cgpa" class="text-xl font-bold text-[#C89028]">0.00</p>
          </div>
        </div>

        <div class="p-4 rounded-xl bg-slate-800/50 border border-slate-700">
          <h4 class="text-xs font-bold text-[#C89028] mb-1">Official Academic Standing Notes</h4>
          <p id="sim-ai-advice" class="text-xs text-slate-300 leading-relaxed"></p>
        </div>
      </div>
    </div>
  `;

  window.runWhatIfSimulation();
}

function setupEventListeners() {
  const loginForm = document.getElementById('student-login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('login-error-msg');
      if (errBox) errBox.classList.add('hidden');

      const name = document.getElementById('login-student-name').value;
      const father_name = document.getElementById('login-father-name').value;
      const registration_no = document.getElementById('login-reg-no').value;
      const extra_field = document.getElementById('login-extra-field')?.value || '';

      const submitBtn = document.getElementById('login-submit-btn');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerText = 'Verifying with Registrar...';
      }

      try {
        const res = await fetch('/api/student/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, father_name, registration_no, extra_field })
        });
        const data = await res.json();

        if (data.success && data.student) {
          currentStudent = data.student;
          currentTimetableState = { data: null, selectedDay: 'all', viewMode: 'cards' };
          showPortalApp();
          loadDashboard();
        } else {
          if (errBox) {
            errBox.innerText = data.error || 'Authentication failed.';
            errBox.classList.remove('hidden');
          }
        }
      } catch (err) {
        if (errBox) {
          errBox.innerText = 'Network error during login.';
          errBox.classList.remove('hidden');
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerText = 'Sign In to Portal';
        }
      }
    });
  }

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      try {
        currentStudent = null;
        currentTimetableState = { data: null, selectedDay: 'all', viewMode: 'cards' };
        await fetch('/api/student/logout', { method: 'POST', cache: 'no-store' });
        window.location.reload();
      } catch (e) {
        window.location.reload();
      }
    });
  }

  let lastFocusRefresh = 0;
  const refreshOnFocus = () => {
    const now = Date.now();
    if (currentStudent && (!document.hidden) && now - lastFocusRefresh > 3000) {
      lastFocusRefresh = now;
      loadDashboard();
    }
  };
  window.addEventListener('focus', refreshOnFocus);
  document.addEventListener('visibilitychange', refreshOnFocus);

  // Hidden admin shortcut: Ctrl+Shift+A or Alt+A
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') || (e.altKey && e.key.toLowerCase() === 'a')) {
      e.preventDefault();
      window.location.href = '/admin';
    }
  });

  // Hidden admin shortcut: Triple-click logo
  let logoClicks = 0;
  let lastLogoClick = 0;
  const logoEls = document.querySelectorAll('header img, #logo-fallback-nav');
  logoEls.forEach(el => {
    el.addEventListener('click', () => {
      const now = Date.now();
      if (now - lastLogoClick < 1000) {
        logoClicks++;
        if (logoClicks >= 3) {
          window.location.href = '/admin';
        }
      } else {
        logoClicks = 1;
      }
      lastLogoClick = now;
    });
  });

  // Explicit tile listeners
  const tileCourses = document.getElementById('tile-registered-courses');
  if (tileCourses) {
    tileCourses.addEventListener('click', (e) => {
      e.preventDefault();
      window.openView('registered-courses');
    });
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}

function formatMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/•\s+(.*)/g, '<li class="ml-4 list-disc">$1</li>')
    .replace(/\n\n/g, '<br/><br/>')
    .replace(/\n/g, '<br/>');
}

// ============================================================================
// SAP MODULES: EXAM DATE SHEET, NOTICES, REQUESTS, ADD/DROP, SCHOLARSHIPS, PASSWORD
// ============================================================================

async function loadExamScheduleView(container) {
  try {
    const res = await fetch('/api/student/exam-schedule', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const exams = data.exams || [];
    if (exams.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold text-slate-200">No Exam Date Sheet Uploaded Yet</p>
          <p class="text-xs">Exam dates and halls will appear here once uploaded by the Administration for ${escapeHtml(data.batch ? `Batch ${data.batch}` : 'your batch')}.</p>
        </div>
      `;
      return;
    }

    const nowMs = (window.GU_LIVE_TIME ? window.GU_LIVE_TIME.getNow().getTime() : Date.now());
    let rowsHtml = exams.map((ex) => {
      let countdown = '—';
      if (ex.exam_date) {
        const dMs = Date.parse(ex.exam_date);
        if (!Number.isNaN(dMs)) {
          const diffDays = Math.ceil((dMs - nowMs) / (1000 * 60 * 60 * 24));
          countdown = diffDays > 0
            ? `<span class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold">${diffDays}d left</span>`
            : diffDays === 0
              ? `<span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold">Today</span>`
              : `<span class="px-2 py-0.5 rounded bg-slate-700 text-slate-400">Completed</span>`;
        }
      }
      const timeStr = [ex.start_time, ex.end_time].filter(Boolean).join(' – ') || 'TBA';
      return `
        <tr class="border-b border-slate-800 hover:bg-slate-800/40">
          <td class="px-3 py-2.5 font-mono font-semibold text-[#C89028]">${escapeHtml(ex.course_code)}</td>
          <td class="px-3 py-2.5 text-slate-200">${escapeHtml(ex.course_title)}</td>
          <td class="px-3 py-2.5 font-mono text-slate-200 whitespace-nowrap">${escapeHtml(ex.exam_date || 'TBA')}</td>
          <td class="px-3 py-2.5 text-slate-300 whitespace-nowrap">${escapeHtml(timeStr)}</td>
          <td class="px-3 py-2.5 text-slate-300">${escapeHtml(ex.room)}</td>
          <td class="px-3 py-2.5 font-mono text-slate-300">${escapeHtml(ex.seat_no)}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${countdown}</td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-wrap justify-between items-center gap-2 text-xs text-slate-400">
          <span>Program: <strong class="text-white">${escapeHtml(data.program_code)}</strong> | Semester: <strong class="text-white">${data.semester_number}</strong>${data.batch ? ` | Batch: <strong class="text-[#C89028]">${escapeHtml(data.batch)}</strong>` : ''}</span>
          <span>Total Papers: <strong class="text-[#C89028]">${exams.length}</strong></span>
        </div>
        <div class="overflow-x-auto rounded-xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left text-xs border-collapse">
            <thead>
              <tr class="bg-slate-950 text-slate-300 border-b border-slate-700">
                <th class="px-3 py-2.5">Course Code</th>
                <th class="px-3 py-2.5">Course Title</th>
                <th class="px-3 py-2.5">Exam Date</th>
                <th class="px-3 py-2.5">Timing</th>
                <th class="px-3 py-2.5">Hall / Room</th>
                <th class="px-3 py-2.5">Seat</th>
                <th class="px-3 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load exam date sheet: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadNoticesView(container) {
  try {
    const res = await fetch('/api/student/notices', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const notices = data.notices || [];
    if (notices.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold text-slate-200">No Notices Posted Yet</p>
          <p class="text-xs">Official announcements and circulars posted by the University Administration will appear here.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="space-y-3">
        ${notices.map((n) => {
          const cat = String(n.category || 'General');
          const catCls = cat === 'Urgent' || cat === 'Exam'
            ? 'bg-red-500/20 text-red-300 border-red-500/40'
            : cat === 'Holiday'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
              : 'bg-sky-500/20 text-sky-300 border-sky-500/40';
          const dateStr = n.created_at ? new Date(n.created_at).toLocaleString() : '';
          return `
            <div class="p-4 rounded-xl bg-slate-800/50 border border-slate-700 space-y-2">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <h4 class="text-sm font-bold text-white">${escapeHtml(n.title)}</h4>
                <div class="flex items-center gap-2 text-[11px]">
                  <span class="px-2 py-0.5 rounded border font-semibold ${catCls}">${escapeHtml(cat)}</span>
                  ${n.target_batch ? `<span class="px-2 py-0.5 rounded bg-[#C89028]/20 text-[#C89028] border border-[#C89028]/40 font-semibold">Batch ${escapeHtml(n.target_batch)}</span>` : '<span class="px-2 py-0.5 rounded bg-slate-700 text-slate-300">All Batches</span>'}
                </div>
              </div>
              <p class="text-xs text-slate-300 leading-relaxed whitespace-pre-line">${escapeHtml(n.body)}</p>
              <p class="text-[11px] text-slate-500">Posted by ${escapeHtml(n.posted_by || 'Admin')} ${dateStr ? `• ${escapeHtml(dateStr)}` : ''}</p>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load notices: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadStudentRequestsView(container) {
  try {
    const res = await fetch('/api/student/requests', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const requests = data.requests || [];
    container.innerHTML = `
      <div class="space-y-6">
        <form onsubmit="event.preventDefault(); window.submitSapStudentRequest();" class="p-4 rounded-xl bg-slate-800/50 border border-slate-700 space-y-3">
          <h4 class="text-sm font-bold text-white">Submit New Application / Clearance Request</h4>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-slate-300 mb-1">Request Type</label>
              <select id="sap-req-type" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white">
                <option value="Bonafide Certificate">Bonafide Certificate</option>
                <option value="Character Certificate">Character Certificate</option>
                <option value="Official Transcript">Official Transcript</option>
                <option value="Degree Clearance">Degree Clearance</option>
                <option value="Leave Application">Leave Application</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label class="block text-xs text-slate-300 mb-1">Subject</label>
              <input id="sap-req-subject" type="text" required placeholder="e.g. Need Bonafide for Scholarship" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white" />
            </div>
          </div>
          <div>
            <label class="block text-xs text-slate-300 mb-1">Details / Reason</label>
            <textarea id="sap-req-details" rows="2" placeholder="Write brief details for Registrar Office..." class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"></textarea>
          </div>
          <button type="submit" class="px-4 py-2 bg-[#C89028] hover:bg-[#B88010] text-[#003050] font-bold rounded-lg text-xs">Submit Request</button>
          <span id="sap-req-msg" class="text-xs ml-2"></span>
        </form>

        <div class="space-y-2">
          <h4 class="text-sm font-bold text-slate-200">My Submitted Requests (${requests.length})</h4>
          ${requests.length === 0 ? '<p class="text-xs text-slate-400">No requests submitted yet.</p>' : requests.map(r => {
            const st = String(r.status || 'Pending');
            const stCls = st === 'Approved' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : st === 'Rejected' ? 'bg-red-500/20 text-red-300 border-red-500/40' : 'bg-amber-500/20 text-amber-300 border-amber-500/40';
            return `
              <div class="p-3.5 rounded-xl bg-slate-800/40 border border-slate-700 flex flex-wrap justify-between items-start gap-2 text-xs">
                <div class="space-y-1">
                  <div class="flex items-center gap-2">
                    <span class="font-bold text-[#C89028]">${escapeHtml(r.request_type)}</span>
                    <span class="text-white font-semibold">— ${escapeHtml(r.subject)}</span>
                  </div>
                  ${r.details ? `<p class="text-slate-400">${escapeHtml(r.details)}</p>` : ''}
                  ${r.admin_remarks ? `<p class="text-sky-300">Admin Remarks: ${escapeHtml(r.admin_remarks)}</p>` : ''}
                </div>
                <span class="px-2.5 py-0.5 rounded border font-bold ${stCls}">${escapeHtml(st)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    window.submitSapStudentRequest = async function () {
      const msg = document.getElementById('sap-req-msg');
      const request_type = document.getElementById('sap-req-type')?.value;
      const subject = document.getElementById('sap-req-subject')?.value;
      const details = document.getElementById('sap-req-details')?.value;
      try {
        const r = await fetch('/api/student/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_type, subject, details })
        });
        const d = await r.json();
        if (!d.success) throw new Error(d.error);
        loadStudentRequestsView(container);
      } catch (e) {
        if (msg) { msg.textContent = e.message; msg.className = 'text-xs text-red-400 ml-2'; }
      }
    };
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load requests: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadCourseRequestsView(container) {
  try {
    const res = await fetch('/api/student/course-requests', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const requests = data.requests || [];
    const catalog = data.catalog || [];

    container.innerHTML = `
      <div class="space-y-6">
        <form onsubmit="event.preventDefault(); window.submitCourseAddDrop();" class="p-4 rounded-xl bg-slate-800/50 border border-slate-700 space-y-3">
          <h4 class="text-sm font-bold text-white">Request Course Add / Drop</h4>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs text-slate-300 mb-1">Action</label>
              <select id="sap-cr-action" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white">
                <option value="Add">Add Course</option>
                <option value="Drop">Drop Course</option>
              </select>
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs text-slate-300 mb-1">Select Course</label>
              <select id="sap-cr-course" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white">
                ${catalog.map(c => `<option value="${escapeHtml(c.code)}" data-title="${escapeHtml(c.title)}">${escapeHtml(c.code)} — ${escapeHtml(c.title)} (${c.credit_hours} CH)</option>`).join('')}
              </select>
            </div>
          </div>
          <div>
            <label class="block text-xs text-slate-300 mb-1">Reason</label>
            <input id="sap-cr-reason" type="text" placeholder="e.g. Prerequisite cleared / Timetable clash" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white" />
          </div>
          <button type="submit" class="px-4 py-2 bg-[#C89028] hover:bg-[#B88010] text-[#003050] font-bold rounded-lg text-xs">Submit Add/Drop Request</button>
          <span id="sap-cr-msg" class="text-xs ml-2"></span>
        </form>

        <div class="space-y-2">
          <h4 class="text-sm font-bold text-slate-200">My Course Add/Drop History (${requests.length})</h4>
          ${requests.length === 0 ? '<p class="text-xs text-slate-400">No add/drop requests submitted yet.</p>' : requests.map(r => {
            const st = String(r.status || 'Pending');
            const stCls = st === 'Approved' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : st === 'Rejected' ? 'bg-red-500/20 text-red-300 border-red-500/40' : 'bg-amber-500/20 text-amber-300 border-amber-500/40';
            return `
              <div class="p-3.5 rounded-xl bg-slate-800/40 border border-slate-700 flex flex-wrap justify-between items-center gap-2 text-xs">
                <div>
                  <span class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold mr-2">${escapeHtml(r.action_type)}</span>
                  <span class="font-mono font-bold text-[#C89028]">${escapeHtml(r.course_code)}</span>
                  <span class="text-slate-200 ml-1">${escapeHtml(r.course_title)}</span>
                  ${r.reason ? `<p class="text-slate-400 mt-1">${escapeHtml(r.reason)}</p>` : ''}
                  ${r.admin_remarks ? `<p class="text-sky-300 mt-1">Remarks: ${escapeHtml(r.admin_remarks)}</p>` : ''}
                </div>
                <span class="px-2.5 py-0.5 rounded border font-bold ${stCls}">${escapeHtml(st)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    window.submitCourseAddDrop = async function () {
      const msg = document.getElementById('sap-cr-msg');
      const sel = document.getElementById('sap-cr-course');
      const course_code = sel?.value;
      const course_title = sel?.options[sel.selectedIndex]?.getAttribute('data-title') || '';
      const action_type = document.getElementById('sap-cr-action')?.value;
      const reason = document.getElementById('sap-cr-reason')?.value;
      try {
        const r = await fetch('/api/student/course-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ course_code, course_title, action_type, reason })
        });
        const d = await r.json();
        if (!d.success) throw new Error(d.error);
        loadCourseRequestsView(container);
      } catch (e) {
        if (msg) { msg.textContent = e.message; msg.className = 'text-xs text-red-400 ml-2'; }
      }
    };
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load course requests: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadScholarshipsView(container) {
  try {
    const res = await fetch('/api/student/scholarships', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const list = data.scholarships || [];
    if (list.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-slate-400 space-y-2">
          <p class="text-sm font-semibold text-slate-200">No Scholarships Assigned</p>
          <p class="text-xs">Any Merit, Need-Based, or Fee Concession awarded by the University Administration will appear here.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="space-y-3">
        ${list.map(s => `
          <div class="p-4 rounded-xl bg-slate-800/50 border border-[#C89028]/40 flex flex-wrap justify-between items-center gap-3">
            <div class="space-y-1">
              <h4 class="text-sm font-bold text-white">${escapeHtml(s.scholarship_name)}</h4>
              <p class="text-xs text-slate-300">Category: <strong class="text-[#C89028]">${escapeHtml(s.category)}</strong> | Session: ${escapeHtml(s.academic_session || 'Current')}</p>
              ${s.remarks ? `<p class="text-xs text-slate-400">${escapeHtml(s.remarks)}</p>` : ''}
            </div>
            <div class="text-right">
              <p class="text-lg font-black text-emerald-400">${Number(s.concession_percent || 0).toFixed(0)}% Concession</p>
              ${Number(s.amount_pkr || 0) > 0 ? `<p class="text-xs text-slate-300">PKR ${Number(s.amount_pkr).toLocaleString()}</p>` : ''}
              <span class="inline-block mt-1 px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">${escapeHtml(s.status || 'Active')}</span>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load scholarships: ${escapeHtml(err.message)}</div>`;
  }
}

function loadChangePasswordView(container) {
  container.innerHTML = `
    <form onsubmit="event.preventDefault(); window.submitChangeStudentPassword();" class="max-w-md mx-auto p-5 rounded-xl bg-slate-800/50 border border-slate-700 space-y-4">
      <div>
        <h4 class="text-sm font-bold text-white">Update Your Portal Password</h4>
        <p class="text-xs text-slate-400 mt-0.5">Minimum 6 characters required.</p>
      </div>
      <div>
        <label class="block text-xs text-slate-300 mb-1">Current Password</label>
        <input id="sap-pw-curr" type="password" required placeholder="Enter current password" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white" />
      </div>
      <div>
        <label class="block text-xs text-slate-300 mb-1">New Password</label>
        <input id="sap-pw-new" type="password" required minlength="6" placeholder="Minimum 6 characters" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white" />
      </div>
      <div>
        <label class="block text-xs text-slate-300 mb-1">Confirm New Password</label>
        <input id="sap-pw-confirm" type="password" required minlength="6" placeholder="Re-enter new password" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white" />
      </div>
      <div class="flex items-center gap-3">
        <button type="submit" class="px-5 py-2 bg-[#C89028] hover:bg-[#B88010] text-[#003050] font-bold rounded-lg text-xs">Update Password</button>
        <span id="sap-pw-msg" class="text-xs"></span>
      </div>
    </form>
  `;

  window.submitChangeStudentPassword = async function () {
    const msg = document.getElementById('sap-pw-msg');
    const currentPassword = document.getElementById('sap-pw-curr')?.value || '';
    const newPassword = document.getElementById('sap-pw-new')?.value || '';
    const confirmPassword = document.getElementById('sap-pw-confirm')?.value || '';
    if (newPassword !== confirmPassword) {
      if (msg) { msg.textContent = 'New passwords do not match.'; msg.className = 'text-xs text-red-400'; }
      return;
    }
    try {
      const r = await fetch('/api/student/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.error);
      if (msg) { msg.textContent = 'Password updated successfully!'; msg.className = 'text-xs text-emerald-400 font-semibold'; }
      document.getElementById('sap-pw-curr').value = '';
      document.getElementById('sap-pw-new').value = '';
      document.getElementById('sap-pw-confirm').value = '';
    } catch (e) {
      if (msg) { msg.textContent = e.message; msg.className = 'text-xs text-red-400'; }
    }
  };
}
