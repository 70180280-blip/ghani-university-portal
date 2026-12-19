/**
 * Ghani University Portal - Admin ERP Management Engine (Bulletproof)
 * 
 * Manages:
 * - Admin Authentication & Session Recovery
 * - AI File Ingestion (Student Lists, Marks, Attendance) with preview, validation & confirmation
 * - Upload History & Data Rollback (Delete upload)
 * - Manual inline editing and single/bulk deletion of students
 * - Live Student Registry with search filter
 * - Export to Excel (.xlsx)
 * - AI Admin Natural Language Search (Safe parameterized queries)
 * - AI At-Risk Student Report & Academic Council Audit
 * - Audit Log Viewer
 * - Category-wise Database Purge Center
 */

// Global State
let currentAdmin = null;
let currentPreviewUploadId = null;
let currentPreviewRecords = [];
let currentPreviewType = 'students';
let currentRawTextPreview = '';
let currentFileMeta = null;
let currentPreviewColumns = null;
let currentPreviewFilename = '';
let currentPreviewStatus = 'preview';
let currentPreviewBatch = '';
let currentEditRecordIdx = -1;

window.setPreviewTargetBatch = function(val) {
  currentPreviewBatch = String(val || '').trim();
  if (Array.isArray(currentPreviewRecords)) {
    currentPreviewRecords = currentPreviewRecords.map(r => ({
      ...r,
      batch: currentPreviewBatch || r.batch
    }));
  }
};

/**
 * Robust Admin Fetch wrapper:
 * - Enforces Accept: application/json
 * - Automatically handles 401 session expiry and prompts re-authentication
 */
async function adminFetch(url, options = {}) {
  const headers = Object.assign({
    'Accept': 'application/json'
  }, options.headers || {});

  const res = await fetch(url, { cache: 'no-store', ...options, headers });
  if (res.status === 401) {
    console.warn('[Admin] Session expired or unauthorized.');
    showAdminLogin();
    const errBox = document.getElementById('admin-login-error');
    if (errBox) {
      errBox.innerText = 'Your admin session has expired. Please sign in again.';
      errBox.classList.remove('hidden');
    }
    throw new Error('Admin session expired. Please sign in again.');
  }
  return res;
}

// ============================================================================
// TOP-LEVEL GLOBAL FUNCTIONS (Immediately accessible to all inline onclick handlers)
// ============================================================================

window.switchAdminTab = function(tabName) {
  if (!currentAdmin) {
    showAdminLogin();
    return;
  }
  const tabs = ['upload', 'overview', 'search', 'atrisk', 'students', 'courses', 'audit', 'messages', 'announcements', 'cleanup'];
  tabs.forEach(t => {
    const el = document.getElementById(`tab-content-${t}`);
    const btn = document.getElementById(`tab-btn-${t}`);
    if (el) {
      el.classList.add('hidden');
      el.style.display = 'none';
    }
    if (btn) {
      btn.classList.remove('bg-gradient-to-r', 'from-[#1B2C46]', 'to-[#621E2B]', 'bg-[#1D6652]', 'bg-[#0B4A78]', 'bg-sky-600', 'text-white', 'border-[#C9A44C]/50', 'border-[#E8C068]/60', 'border-[#E6B956]/60', 'shadow');
      if (t !== 'cleanup') btn.classList.add('text-slate-400');
    }
  });

  const activeEl = document.getElementById(`tab-content-${tabName}`);
  const activeBtn = document.getElementById(`tab-btn-${tabName}`);
  if (activeEl) {
    activeEl.classList.remove('hidden');
    activeEl.style.display = 'block';
  }
  if (activeBtn) {
    activeBtn.classList.add('bg-gradient-to-r', 'from-[#1B2C46]', 'to-[#621E2B]', 'text-white', 'border', 'border-[#E6B956]/60', 'shadow');
    activeBtn.classList.remove('text-slate-400');
  }

  try {
    if (tabName === 'overview') {
      if (typeof window.loadAdminDashboardStats === 'function') window.loadAdminDashboardStats();
      if (typeof window.loadUploadHistory === 'function') window.loadUploadHistory();
    }
    if (tabName === 'atrisk') {
      if (typeof window.loadAtRiskReport === 'function') window.loadAtRiskReport();
    }
    if (tabName === 'messages') {
      if (typeof window.loadAdminMessagesTab === 'function') window.loadAdminMessagesTab();
    }
    if (tabName === 'announcements') {
      if (typeof window.loadAdminAnnouncementsTab === 'function') window.loadAdminAnnouncementsTab();
    }
    if (tabName === 'students') {
      if (typeof window.loadStudentManager === 'function') window.loadStudentManager();
    }
    if (tabName === 'courses') {
      if (typeof window.loadCoursesCatalog === 'function') window.loadCoursesCatalog();
    }
    if (tabName === 'audit') {
      if (typeof window.loadAuditLogs === 'function') window.loadAuditLogs();
    }
  } catch (err) {
    console.error(`Error loading data for tab ${tabName}:`, err);
  }
};

// Smooth Non-blocking Notification Toast
window.showAdminToast = function(message, type = 'success') {
  let toastContainer = document.getElementById('admin-toast-container');
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.id = 'admin-toast-container';
    toastContainer.className = 'fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none';
    document.body.appendChild(toastContainer);
  }

  const toast = document.createElement('div');
  toast.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-2xl border text-xs font-bold flex items-center gap-2.5 transition-all duration-300 transform translate-y-2 opacity-0 ${
    type === 'success'
      ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200'
      : 'bg-red-950/95 border-red-500/50 text-red-200'
  }`;
  toast.innerHTML = `
    <span class="text-base">${type === 'success' ? '✓' : '⚠️'}</span>
    <span>${escapeHtml(message)}</span>
  `;
  toastContainer.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.remove('translate-y-2', 'opacity-0');
  });

  setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 300);
  }, 3500);
};

window.handleDeleteStudent = async function(id, name, reg) {
  if (!confirm(`Are you sure you want to delete student "${name}" (${reg})?\nClick OK to confirm.`)) {
    return;
  }

  try {
    const res = await adminFetch(`/api/admin/students/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      window.showAdminToast(data.message || `Student ${name} deleted successfully.`);
      if (window.loadStudentManager) window.loadStudentManager();
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
    } else {
      window.showAdminToast(`Error: ${data.error}`, 'error');
    }
  } catch (err) {
    window.showAdminToast(`Delete error: ${err.message}`, 'error');
  }
};

window.handleDeleteAllStudents = async function() {
  if (!confirm('Are you sure you want to permanently delete ALL student profiles and academic records?\nClick OK to confirm.')) {
    return;
  }

  try {
    const res = await adminFetch('/api/admin/students', { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      window.showAdminToast(data.message || 'All students deleted successfully.');
      if (window.loadStudentManager) window.loadStudentManager();
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
    } else {
      window.showAdminToast(`Error: ${data.error}`, 'error');
    }
  } catch (err) {
    window.showAdminToast(`Error: ${err.message}`, 'error');
  }
};

window.handleDeleteCourse = async function(code, title) {
  if (!confirm(`Are you sure you want to delete course "${code} - ${title}"?\nClick OK to confirm.`)) {
    return;
  }

  try {
    const res = await adminFetch(`/api/admin/courses/${encodeURIComponent(code)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      window.showAdminToast(data.message || `Course ${code} deleted successfully.`);
      if (window.loadCoursesCatalog) window.loadCoursesCatalog();
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
    } else {
      window.showAdminToast(`Error: ${data.error}`, 'error');
    }
  } catch (err) {
    window.showAdminToast(`Delete error: ${err.message}`, 'error');
  }
};

window.handleDeleteAllCourses = async function() {
  if (!confirm('Are you sure you want to permanently delete ALL courses from curriculum?\nClick OK to confirm.')) {
    return;
  }

  try {
    const res = await adminFetch('/api/admin/courses', { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      window.showAdminToast(data.message || 'All courses deleted successfully.');
      if (window.loadCoursesCatalog) window.loadCoursesCatalog();
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
    } else {
      window.showAdminToast(`Error: ${data.error}`, 'error');
    }
  } catch (err) {
    window.showAdminToast(`Error: ${err.message}`, 'error');
  }
};

window.handlePurgeCategory = async function(category, label) {
  if (!confirm(`CRITICAL PURGE: Are you sure you want to permanently delete ${label}?\nClick OK to execute.`)) {
    return;
  }

  try {
    const res = await adminFetch('/api/admin/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category })
    });
    const data = await res.json();
    if (data.success) {
      window.showAdminToast(data.message || `Successfully purged ${label}.`);
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
      if (category === 'students' || category === 'all') {
        if (window.loadStudentManager) window.loadStudentManager();
      }
      if (category === 'courses' || category === 'all') {
        if (window.loadCoursesCatalog) window.loadCoursesCatalog();
      }
      if (category === 'uploads' || category === 'all') {
        if (window.loadUploadHistory) window.loadUploadHistory();
      }
    } else {
      window.showAdminToast(`Purge Error: ${data.error}`, 'error');
    }
  } catch (err) {
    window.showAdminToast(`Purge Request Failed: ${err.message}`, 'error');
  }
};

window.retryDbConnection = async function() {
  const dot = document.getElementById('db-status-dot');
  const ping = document.getElementById('db-status-ping');
  const text = document.getElementById('db-status-text');
  const pill = document.getElementById('db-indicator-pill');

  if (text) {
    text.className = 'hidden';
    text.innerText = '';
  }
  if (dot) {
    dot.className = 'relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400 animate-pulse shadow-[0_0_8px_rgba(251,191,36,0.9)]';
  }
  if (ping) ping.className = 'hidden';
  if (pill) pill.title = 'Connecting to database...';

  try {
    const res = await fetch('/api/admin/db/retry', { method: 'POST', headers: { 'Accept': 'application/json' } });
    const data = await res.json();
    await window.loadDbStatus();

    if (data.success && (data.connected || data.isPostgres || data.isMySQL)) {
      console.log(`${data.engine || 'Cloud DB'} connection verified successfully.`);
    } else {
      const noticeMsg = typeof data.error === 'object' ? (data.error?.message || JSON.stringify(data.error)) : (data.error || 'Connection check failed');
      alert(`Database Notice: ${noticeMsg}\n\nPlease verify Vercel Storage (Postgres) or MySQL credentials.`);
    }
  } catch (err) {
    await window.loadDbStatus();
    alert(`Connection check error: ${err.message || 'Network error'}`);
  }
};

window.loadDbStatus = async function() {
  const dot = document.getElementById('db-status-dot');
  const ping = document.getElementById('db-status-ping');
  const text = document.getElementById('db-status-text');
  const pill = document.getElementById('db-indicator-pill');

  try {
    const res = await fetch('/api/admin/db/status', { headers: { 'Accept': 'application/json' } });
    const data = await res.json();

    if (data.success && (data.connected || data.isPostgres || data.isMySQL)) {
      // GREEN DOT: Connected to active Cloud Database (Vercel Postgres or MySQL)
      if (dot) {
        dot.className = 'relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.9)]';
      }
      if (ping) {
        ping.className = 'animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75';
      }
      if (text) {
        text.className = 'hidden';
        text.innerText = '';
      }
      if (pill) {
        const engineLabel = data.engine || (data.isPostgres ? 'PostgreSQL' : 'MySQL');
        pill.title = `Database Connected (${engineLabel} Live: ${data.counts?.students || 0} students). Click to test.`;
      }
    } else {
      // RED DOT: Disconnected
      if (dot) {
        dot.className = 'relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]';
      }
      if (ping) {
        ping.className = 'hidden';
      }
      if (text) {
        text.className = 'hidden';
        text.innerText = '';
      }
      if (pill) {
        pill.title = `Database Disconnected: ${data.lastError || 'Click to test & reconnect'}`;
      }
    }
  } catch (err) {
    if (dot) {
      dot.className = 'relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]';
    }
    if (ping) ping.className = 'hidden';
    if (text) {
      text.className = 'hidden';
      text.innerText = '';
    }
    if (pill) {
      pill.title = `Database Check Error: ${err.message}. Click to reconnect.`;
    }
  }
};

window.handleAiSearch = async function(queryText) {
  const input = document.getElementById('ai-search-input');
  const query = queryText || (input ? input.value.trim() : '');
  if (!query) return;

  if (input) input.value = query;

  const resultsArea = document.getElementById('ai-search-results-area');
  const explanationBox = document.getElementById('ai-search-explanation');
  const tableContainer = document.getElementById('ai-search-table-container');

  if (resultsArea) resultsArea.classList.remove('hidden');
  if (explanationBox) explanationBox.innerHTML = 'Searching institutional records database...';
  if (tableContainer) tableContainer.innerHTML = '<div class="p-6 text-center text-slate-400">Retrieving database records...</div>';

  try {
    const res = await adminFetch('/api/admin/ai/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });
    const data = await res.json();

    if (!data.success) {
      if (explanationBox) explanationBox.innerHTML = `<span class="text-red-400">Search error: ${data.error}</span>`;
      if (tableContainer) tableContainer.innerHTML = '';
      return;
    }

    if (explanationBox) explanationBox.innerHTML = `<strong>Active Filter:</strong> ${data.explanation} (${data.rowCount} rows returned)`;

    const exportBtn = document.getElementById('ai-search-export-btn');
    if (!data.data || data.data.length === 0) {
      if (exportBtn) { exportBtn.classList.add('hidden'); exportBtn.classList.remove('flex'); }
      if (tableContainer) tableContainer.innerHTML = '<div class="p-4 text-center text-slate-400">No matching records found.</div>';
      return;
    }

    window.currentAiSearchResults = data.data;
    if (exportBtn) {
      exportBtn.classList.remove('hidden');
      exportBtn.classList.add('flex');
    }

    const columns = Object.keys(data.data[0]);
    let html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            ${columns.map(c => `<th class="py-2.5 px-3 uppercase text-[10px]">${c.replace(/_/g, ' ')}</th>`).join('')}
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/50">
    `;

    data.data.forEach(row => {
      html += `
        <tr class="hover:bg-slate-800/40">
          ${columns.map(c => `<td class="py-2 px-3">${row[c] !== null ? escapeHtml(row[c]) : '—'}</td>`).join('')}
        </tr>
      `;
    });

    html += `</tbody></table>`;
    if (tableContainer) tableContainer.innerHTML = html;

  } catch (err) {
    if (explanationBox) explanationBox.innerHTML = `<span class="text-red-400">Search failed: ${err.message}</span>`;
  }
};

window.exportAiSearchResults = function() {
  if (!window.currentAiSearchResults || window.currentAiSearchResults.length === 0) {
    alert('No search results available to export.');
    return;
  }
  const rows = window.currentAiSearchResults;
  const headers = Object.keys(rows[0]);
  const csvLines = [headers.join(',')];
  for (const r of rows) {
    const line = headers.map(h => {
      let val = r[h] === null || r[h] === undefined ? '' : String(r[h]);
      if (val.includes(',') || val.includes('"') || val.includes('\n')) {
        val = `"${val.replace(/"/g, '""')}"`;
      }
      return val;
    }).join(',');
    csvLines.push(line);
  }
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gu_database_search_${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

window.handleDeleteUpload = async function(id) {
  if (!confirm(`Are you sure you want to delete Upload #${id} and associated records?\nClick OK to confirm.`)) {
    return;
  }

  try {
    const res = await adminFetch(`/api/admin/upload/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      window.showAdminToast(data.message || `Upload #${id} deleted successfully.`);
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
      if (window.loadStudentManager) window.loadStudentManager();
      if (window.loadUploadHistory) window.loadUploadHistory();
    } else {
      window.showAdminToast(`Error: ${data.error}`, 'error');
    }
  } catch (err) {
    window.showAdminToast(`Delete error: ${err.message}`, 'error');
  }
};

window.confirmPreviewData = async function() {
  const confirmBtn = document.getElementById('confirm-upload-btn');
  const btnLabel = document.getElementById('confirm-btn-label');
  const previewArea = document.getElementById('upload-preview-area');

  // Recover uploadId defensively from memory or DOM
  if (!currentPreviewUploadId) {
    currentPreviewUploadId = (confirmBtn && confirmBtn.getAttribute('data-upload-id')) ||
                             (previewArea && previewArea.getAttribute('data-upload-id')) ||
                             localStorage.getItem('gtiu_current_upload_id');
  }

  if (!currentPreviewUploadId) {
    alert('Notice: No active upload batch found. Please choose an Excel/PDF file and click "Process File & Generate Preview" first.');
    return;
  }

  // Scrape edited input fields from preview table if currentPreviewRecords is empty
  if (!currentPreviewRecords || currentPreviewRecords.length === 0) {
    const rows = document.querySelectorAll('#preview-table-container tbody tr');
    currentPreviewRecords = [];
    rows.forEach(tr => {
      const inputs = tr.querySelectorAll('input');
      if (inputs.length >= 5) {
        currentPreviewRecords.push({
          registration_no: inputs[0].value.trim(),
          student_name: inputs[1].value.trim(),
          father_name: inputs[2].value.trim(),
          phone: inputs[3].value.trim(),
          father_phone: inputs[4].value.trim(),
          program_code: inputs[5] ? inputs[5].value.trim() : 'BSCS',
          current_semester: 1
        });
      }
    });
  }

  let isConfirmedSuccess = false;

  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.className = 'px-6 py-2.5 bg-amber-600 text-white rounded-xl text-xs font-bold transition shadow-lg flex items-center gap-2 cursor-wait';
    confirmBtn.innerHTML = `
      <div class="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
      <span id="confirm-btn-label">Committing data to Cloud Database...</span>
    `;
  }

  try {
    const res = await adminFetch('/api/admin/upload/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uploadId: currentPreviewUploadId,
        records: currentPreviewRecords,
        detectedType: currentPreviewType,
        targetBatch: currentPreviewBatch || undefined
      })
    });
    const data = await res.json();

    if (data.success) {
      isConfirmedSuccess = true;
      currentPreviewStatus = 'confirmed';
      const savedCount = data.savedCount || currentPreviewRecords.length;

      // 1. Permanently update button to GREEN "Thank You - Data Successfully Saved in Database"
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.className = 'px-6 py-2.5 bg-emerald-500 text-slate-950 font-black rounded-xl text-xs shadow-[0_0_25px_rgba(16,185,129,0.9)] flex items-center gap-2 cursor-default transition';
        confirmBtn.innerHTML = `
          <svg class="w-4 h-4 text-slate-950" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>
          <span id="confirm-btn-label">✓ Saved in University Database</span>
        `;
      }

      // Update indicator dot & header text to Green
      const indDot = document.getElementById('preview-indicator-dot');
      if (indDot) indDot.className = 'w-3 h-3 rounded-full bg-emerald-400';
      const hText = document.getElementById('preview-heading-text');
      if (hText) hText.innerText = 'Extracted Data Preview (✓ Successfully Saved to Cloud Database)';

      // 2. Render prominent Success Banner at top of preview area
      const successContainer = document.getElementById('commit-success-container');
      if (successContainer) {
        successContainer.innerHTML = `
          <div class="mb-4 p-5 rounded-2xl bg-gradient-to-r from-emerald-950/95 via-emerald-900/90 to-slate-900 border-2 border-emerald-400 text-emerald-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 shadow-2xl">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-400 flex items-center justify-center text-emerald-300 shrink-0">
                <svg class="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>
              </div>
              <div>
                <h4 class="text-base font-black text-white flex items-center gap-2">
                  <span>Thank You for Submitting the Data!</span>
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-400 text-slate-950">✓ Committed to Database</span>
                </h4>
                <p class="text-xs text-emerald-200 mt-1">
                  All <strong>${savedCount} records</strong> have been successfully processed and permanently stored into the Cloud Postgres database.
                </p>
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              ${currentPreviewType === 'timetable' ? `
                <button onclick="window.switchAdminTab('overview')" class="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg transition flex items-center gap-1.5">
                  <span>View in Upload History</span>
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
                </button>
              ` : `
                <button onclick="window.switchAdminTab('students')" class="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg transition flex items-center gap-1.5">
                  <span>Open Student Registry</span>
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
                </button>
              `}
            </div>
          </div>
        `;
      }

      if (typeof window.loadUploadHistory === 'function') {
        window.loadUploadHistory();
      }

      // 3. Update all table row validation badges to "✓ Saved in Database"
      const validationBadges = document.querySelectorAll('.preview-validation-badge');
      validationBadges.forEach(badge => {
        badge.className = 'preview-validation-badge px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1';
        badge.innerHTML = `<svg class="w-3 h-3 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg> <span>Saved in Database</span>`;
      });

      // 4. Update KPI numbers and Student Registry list in real-time
      if (typeof window.loadAdminDashboardStats === 'function') {
        window.loadAdminDashboardStats();
      }
      if (typeof window.loadStudentManager === 'function') {
        window.loadStudentManager();
      }
    } else {
      const errStr = typeof data.error === 'object' ? (data.error?.message || JSON.stringify(data.error)) : (data.error || 'Failed to confirm data.');
      alert(`Error: ${errStr}`);
    }
  } catch (err) {
    alert(`Confirmation error: ${err.message}`);
  } finally {
    if (!isConfirmedSuccess && confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.className = 'px-6 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-lg shadow-red-900/50 flex items-center gap-2 cursor-pointer';
      confirmBtn.innerHTML = `
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/></svg>
        <span id="confirm-btn-label">Confirm &amp; Commit to Database</span>
      `;
    }
  }
};

window.updatePreviewRow = function(idx, field, value) {
  const row = currentPreviewRecords[idx];
  if (!row) return;
  row[field] = value;
  if (field === 'attendance_held' || field === 'attendance_present') {
    const h = Number(row.attendance_held ?? row.total_classes_held ?? 0);
    const p = Number(row.attendance_present ?? row.total_classes_attended ?? 0);
    row.attendance_absent = Math.max(0, h - p);
    row.attendance_percentage = h > 0 ? Math.round((p / h) * 1000) / 10 : 0;
    rerenderCurrentPreview();
  }
};

window.toggleRawExplorer = function(forceState) {
  const panel = document.getElementById('raw-file-explorer-panel');
  if (!panel) return;
  const shouldOpen = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !shouldOpen);
  if (shouldOpen) {
    window.filterRawExplorerText(document.getElementById('raw-explorer-search')?.value || '');
  }
};

window.filterRawExplorerText = function(query) {
  const pre = document.getElementById('raw-explorer-content');
  if (!pre) return;
  const full = currentRawTextPreview || '';
  if (!full.trim()) {
    pre.textContent = 'No raw text extracted from this upload (e.g. image-only document parsed into structured fields below).';
    return;
  }
  const q = String(query || '').trim().toLowerCase();
  if (!q) {
    pre.textContent = full;
    return;
  }
  const filteredLines = full.split(/\r?\n/).filter(l => l.toLowerCase().includes(q));
  pre.textContent = filteredLines.length
    ? filteredLines.join('\n')
    : `No lines matching "${query}" in extracted text.`;
};

window.deletePreviewRecord = function(idx) {
  if (idx < 0 || idx >= currentPreviewRecords.length) return;
  currentPreviewRecords.splice(idx, 1);
  rerenderCurrentPreview();
  if (typeof window.showAdminToast === 'function') {
    window.showAdminToast('Row removed from preview. Click Confirm / Save Changes to apply.');
  }
};

function rerenderCurrentPreview() {
  renderPreviewTable({
    uploadId: currentPreviewUploadId,
    filename: currentPreviewFilename,
    detectedType: currentPreviewType,
    status: currentPreviewStatus,
    batch: currentPreviewBatch,
    summary: document.getElementById('preview-summary-text')?.dataset?.rawSummary || '',
    columns: currentPreviewColumns,
    rawTextPreview: currentRawTextPreview,
    fileMeta: currentFileMeta,
    records: currentPreviewRecords
  });
}

function getPreviewModalFieldsForType(type, sample) {
  const t = String(type || '').toLowerCase();
  if (t === 'exam_slips' || t === 'exam_hall_slips' || t === 'admit_cards') {
    return [
      { key: 'registration_no', label: 'Registration No', type: 'text' },
      { key: 'roll_number', label: 'Roll Number', type: 'text' },
      { key: 'student_name', label: 'Student Name', type: 'text' },
      { key: 'father_name', label: 'Father Name', type: 'text' },
      { key: 'semester', label: 'Semester', type: 'text' },
      { key: 'program', label: 'Program', type: 'text' },
      { key: 'exam_venue', label: 'Exam Venue', type: 'text', full: true }
    ];
  }
  if (t === 'students' || t === 'student_list') {
    return [
      { key: 'registration_no', label: 'Registration No', type: 'text' },
      { key: 'student_name', label: 'Student Name', type: 'text' },
      { key: 'father_name', label: 'Father Name', type: 'text' },
      { key: 'phone', label: 'Student Phone', type: 'text' },
      { key: 'father_phone', label: 'Father Phone', type: 'text' },
      { key: 'program_code', label: 'Program', type: 'text' },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'current_semester', label: 'Semester', type: 'number' }
    ];
  }
  if (t === 'attendance') {
    return [
      { key: 'registration_no', label: 'Registration No', type: 'text' },
      { key: 'student_name', label: 'Student Name', type: 'text' },
      { key: 'father_name', label: 'Father Name', type: 'text' },
      { key: 'course_code', label: 'Course Code', type: 'text' },
      { key: 'attendance_held', label: 'Classes Held', type: 'number' },
      { key: 'attendance_present', label: 'Classes Attended', type: 'number' },
      { key: 'attendance_absent', label: 'Classes Absent', type: 'number' }
    ];
  }
  if (t === 'timetable') {
    return [
      { key: 'day', label: 'Day', type: 'text' },
      { key: 'time_slot', label: 'Time Slot', type: 'text' },
      { key: 'course_code', label: 'Course Code', type: 'text' },
      { key: 'course_name', label: 'Course Title', type: 'text' },
      { key: 'instructor', label: 'Instructor', type: 'text' },
      { key: 'room', label: 'Room / Venue', type: 'text' },
      { key: 'semester', label: 'Semester', type: 'text' }
    ];
  }
  if (t === 'registered_courses' || t === 'courses') {
    return [
      { key: 'course_code', label: 'Course Code', type: 'text' },
      { key: 'course_name', label: 'Course Title', type: 'text', full: true },
      { key: 'credit_hours', label: 'Credit Hours', type: 'number' },
      { key: 'semester', label: 'Semester', type: 'number' },
      { key: 'program_code', label: 'Program', type: 'text' }
    ];
  }
  if (Array.isArray(sample?.courses) && sample.courses.length > 0) {
    return [
      { key: 'registration_no', label: 'Registration No', type: 'text' },
      { key: 'student_name', label: 'Student Name', type: 'text' },
      { key: 'father_name', label: 'Father Name', type: 'text' },
      { key: 'semester_number', label: 'Semester', type: 'number' },
      { key: 'gpa', label: 'Semester SGPA', type: 'number' }
    ];
  }
  if (t === 'raw_table') {
    const cols = Array.isArray(currentPreviewColumns) && currentPreviewColumns.length
      ? currentPreviewColumns
      : Object.keys(sample || {})
          .filter(k => !['flags', 'needsReview', 'hasErrors', 'student_id', '_row_index', 'confidence'].includes(k))
          .map(k => ({ key: k, label: k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) }));
    return cols.map(c => ({ key: c.key, label: c.label, type: 'text' }));
  }
  return [
    { key: 'registration_no', label: 'Registration No', type: 'text' },
    { key: 'student_name', label: 'Student Name', type: 'text' },
    { key: 'father_name', label: 'Father Name', type: 'text' },
    { key: 'course_code', label: 'Course Code', type: 'text' },
    { key: 'assignment_marks', label: 'Assignment', type: 'number' },
    { key: 'quiz_marks', label: 'Quiz', type: 'number' },
    { key: 'mid_marks', label: 'Midterm', type: 'number' },
    { key: 'final_marks', label: 'Final Exam', type: 'number' },
    { key: 'total_obtained', label: 'Total Obtained', type: 'number' }
  ];
}

window.openPreviewRecordEditor = function(idx) {
  currentEditRecordIdx = idx;
  const isNew = idx < 0;
  const r = isNew ? {} : (currentPreviewRecords[idx] || {});
  const modal = document.getElementById('preview-edit-modal');
  const titleEl = document.getElementById('preview-edit-modal-title');
  const subEl = document.getElementById('preview-edit-modal-subtitle');
  const body = document.getElementById('preview-edit-modal-body');
  if (!modal || !body) return;

  titleEl.textContent = isNew ? 'Add New Row to Extracted Preview' : 'Edit Extracted File Record';
  subEl.textContent = `${String(currentPreviewType || 'data').toUpperCase()} • ${currentPreviewFilename || 'Uploaded Document'}`;

  const fields = getPreviewModalFieldsForType(currentPreviewType, r);
  let html = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">';
  fields.forEach(f => {
    const val = f.key === 'semester' ? (r.semester || r.semester_number || '') : (r[f.key] ?? '');
    html += `
      <div class="${f.full ? 'sm:col-span-2' : ''}">
        <label class="block text-[11px] font-semibold text-slate-300 mb-1">${escapeHtml(f.label)}</label>
        <input data-preview-field="${escapeHtml(f.key)}" type="${f.type === 'number' ? 'number' : 'text'}" step="any" value="${escapeHtml(String(val))}"
               class="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0B4A78] focus:ring-1 focus:ring-[#C89028]" />
      </div>
    `;
  });
  html += '</div>';

  // Nested exam slip papers editor
  const papers = Array.isArray(r.schedule) && r.schedule.length ? r.schedule : (Array.isArray(r.courses) ? r.courses : null);
  const tLower = String(currentPreviewType || '').toLowerCase();
  if ((tLower === 'exam_slips' || tLower === 'exam_hall_slips' || tLower === 'admit_cards') && (papers || isNew)) {
    const list = papers || [];
    html += `
      <div class="pt-3 border-t border-slate-800 space-y-2">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-bold text-[#E8C068]">Scheduled Papers (${list.length})</h4>
          <button type="button" onclick="window.addModalPaperRow()" class="px-2.5 py-1 bg-[#0B4A78] hover:bg-[#003050] text-white rounded-lg text-[11px] font-bold">+ Add Paper</button>
        </div>
        <div id="modal-papers-list" class="space-y-2">
          ${list.map((p, pi) => `
            <div class="grid grid-cols-12 gap-1.5 items-center bg-slate-800/60 p-2 rounded-lg border border-slate-700" data-paper-row="${pi}">
              <input data-p="date" value="${escapeHtml(p.date || '')}" placeholder="Date" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
              <input data-p="day" value="${escapeHtml(p.day || '')}" placeholder="Day" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
              <input data-p="time" value="${escapeHtml(p.time || '')}" placeholder="Time" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
              <input data-p="course_code" value="${escapeHtml(p.course_code || '')}" placeholder="Code" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-sky-300 font-bold" />
              <input data-p="course_title" value="${escapeHtml(p.course_title || '')}" placeholder="Course Title" class="col-span-3 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
              <button type="button" onclick="this.closest('[data-paper-row]').remove()" class="col-span-1 text-red-400 hover:text-red-300 text-xs font-bold text-center">✕</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  } else if (Array.isArray(r.courses) && r.courses.length > 0) {
    html += `
      <div class="pt-3 border-t border-slate-800 space-y-2">
        <h4 class="text-xs font-bold text-[#E8C068]">Course Marks (${r.courses.length})</h4>
        <div id="modal-marks-courses-list" class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          ${r.courses.map((c, ci) => `
            <div class="flex items-center gap-2 bg-slate-800/60 p-2 rounded-lg border border-slate-700" data-course-mark-row="${ci}">
              <input data-cm="course_code" value="${escapeHtml(c.course_code || '')}" class="w-20 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-sky-300 font-bold" />
              <input data-cm="marks" type="number" step="0.5" value="${Number(c.marks || 0)}" class="w-16 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white text-center" />
              <input data-cm="grade" value="${escapeHtml(c.grade || '')}" class="w-14 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-emerald-300 text-center font-bold" />
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  body.innerHTML = html;
  modal.classList.remove('hidden');
};

window.addModalPaperRow = function() {
  const list = document.getElementById('modal-papers-list');
  if (!list) return;
  const div = document.createElement('div');
  div.className = 'grid grid-cols-12 gap-1.5 items-center bg-slate-800/60 p-2 rounded-lg border border-slate-700';
  div.setAttribute('data-paper-row', String(list.children.length));
  div.innerHTML = `
    <input data-p="date" placeholder="Date" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
    <input data-p="day" placeholder="Day" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
    <input data-p="time" placeholder="09:00 AM" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
    <input data-p="course_code" placeholder="CS401" class="col-span-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-sky-300 font-bold" />
    <input data-p="course_title" placeholder="Course Title" class="col-span-3 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-white" />
    <button type="button" onclick="this.closest('[data-paper-row]').remove()" class="col-span-1 text-red-400 hover:text-red-300 text-xs font-bold text-center">✕</button>
  `;
  list.appendChild(div);
};

window.closePreviewEditModal = function() {
  const modal = document.getElementById('preview-edit-modal');
  if (modal) modal.classList.add('hidden');
};

window.savePreviewRecordModal = function() {
  const body = document.getElementById('preview-edit-modal-body');
  if (!body) return;
  const isNew = currentEditRecordIdx < 0;
  const target = isNew ? { flags: [] } : { ...(currentPreviewRecords[currentEditRecordIdx] || {}) };

  body.querySelectorAll('[data-preview-field]').forEach(inp => {
    const key = inp.getAttribute('data-preview-field');
    const val = inp.type === 'number' && inp.value !== '' ? Number(inp.value) : inp.value.trim();
    target[key] = val;
    if (key === 'semester' && val) target.semester_number = parseInt(val, 10) || val;
    if (key === 'attendance_present' || key === 'attendance_held' || key === 'attendance_absent') {
      const h = Number(target.attendance_held || 0);
      const p = key === 'attendance_absent' && h > 0
        ? Math.max(0, h - Number(target.attendance_absent || 0))
        : Number(target.attendance_present || 0);
      target.attendance_present = p;
      target.attendance_absent = Math.max(0, h - p);
      target.attendance_percentage = h > 0 ? Math.round((p / h) * 1000) / 10 : 0;
    }
  });

  const paperRows = body.querySelectorAll('[data-paper-row]');
  if (paperRows.length > 0 || document.getElementById('modal-papers-list')) {
    const updatedPapers = [];
    paperRows.forEach((rowEl, i) => {
      const obj = { sr: i + 1 };
      rowEl.querySelectorAll('[data-p]').forEach(el => {
        obj[el.getAttribute('data-p')] = el.value.trim();
      });
      if (obj.course_code || obj.course_title) updatedPapers.push(obj);
    });
    target.courses = updatedPapers;
    target.schedule = updatedPapers;
  }

  const courseMarkRows = body.querySelectorAll('[data-course-mark-row]');
  if (courseMarkRows.length > 0 && Array.isArray(target.courses)) {
    courseMarkRows.forEach((rowEl, i) => {
      if (!target.courses[i]) return;
      rowEl.querySelectorAll('[data-cm]').forEach(el => {
        const k = el.getAttribute('data-cm');
        target.courses[i][k] = k === 'marks' ? Number(el.value || 0) : el.value.trim();
      });
    });
  }

  if (isNew) {
    currentPreviewRecords.push(target);
  } else {
    currentPreviewRecords[currentEditRecordIdx] = target;
  }

  window.closePreviewEditModal();
  rerenderCurrentPreview();
  if (typeof window.showAdminToast === 'function') {
    window.showAdminToast('Preview updated! Click "Confirm & Commit to Database" to save permanently.');
  }
};

window.editPreviewRecord = function(idx) {
  window.openPreviewRecordEditor(idx);
};

window.openUploadExplorer = async function(uploadId) {
  try {
    const res = await adminFetch(`/api/admin/upload/${uploadId}`);
    const data = await res.json();
    if (!data.success || !data.upload) {
      alert(data.error || 'Could not load uploaded file details.');
      return;
    }
    const u = data.upload;
    window.switchAdminTab('upload');
    renderPreviewTable({
      uploadId: u.id,
      filename: u.filename,
      fileType: u.fileType,
      detectedType: u.detectedType,
      status: u.status,
      summary: u.summary,
      courseCode: u.courseCode,
      columns: u.columns,
      rawTextPreview: u.rawTextPreview,
      fileMeta: u.fileMeta,
      warnings: u.warnings,
      records: u.records || []
    });
    const area = document.getElementById('upload-preview-area');
    if (area) area.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    alert(`Failed to open file explorer: ${err.message}`);
  }
};

window.loadAtRiskReport = async function() {
  const container = document.getElementById('atrisk-report-container');
  if (!container) return;
  container.innerHTML = '<div class="p-6 text-center text-slate-400"><div class="inline-block animate-spin rounded-full h-5 w-5 border-b-2 border-sky-400 mb-2"></div><br/>Compiling academic standing and attendance compliance audit...</div>';

  try {
    const res = await adminFetch('/api/admin/ai/at-risk');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (data.totalFlagged === 0) {
      container.innerHTML = `
        <div class="p-8 rounded-xl bg-slate-800/40 border border-slate-700 text-center space-y-2">
          <div class="inline-flex p-3 rounded-full bg-emerald-500/20 text-emerald-400 mb-1">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>
          </div>
          <h4 class="text-sm font-bold text-white">All Clear — No At-Risk Students</h4>
          <p class="text-slate-400 text-xs">All registered students currently maintain required academic standing and attendance thresholds.</p>
        </div>
      `;
      return;
    }

    let html = `
      <div class="space-y-6">
        <div class="p-5 rounded-xl bg-slate-800 border border-red-500/30 text-xs space-y-2">
          <div class="flex justify-between items-center">
            <span class="font-bold text-red-400 uppercase tracking-wide">Institutional Academic Council Risk Assessment</span>
            <span class="px-2.5 py-1 bg-red-500/20 text-red-400 font-bold rounded">${data.totalFlagged} Students Flagged</span>
          </div>
          <div class="text-slate-300 leading-relaxed space-y-2 mt-2">
            ${formatMarkdown(data.aiSummary)}
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
    `;

    data.students.forEach(s => {
      html += `
        <div class="p-4 rounded-xl bg-slate-800/40 border border-slate-700 space-y-2 text-xs">
          <div class="flex justify-between items-start">
            <div>
              <span class="font-bold text-slate-200 text-sm">${escapeHtml(s.name)}</span>
              <p class="text-slate-400 font-mono">${escapeHtml(s.registration_no)} | ${escapeHtml(s.program_code)}</p>
            </div>
            <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">Action Needed</span>
          </div>
          <div class="p-2.5 rounded bg-slate-900/60 border border-slate-800 space-y-1">
            <p class="text-slate-400">Father: <strong class="text-slate-300">${escapeHtml(s.father_name || '—')}</strong></p>
            <p class="text-slate-400">Attendance: <strong class="${s.attendance_pct < 75 ? 'text-red-400' : 'text-slate-200'}">${s.attendance_pct}%</strong></p>
            <p class="text-slate-400">CGPA: <strong class="${s.cgpa < 2.0 ? 'text-red-400' : 'text-slate-200'}">${Number(s.cgpa).toFixed(2)}</strong></p>
          </div>
          <div class="space-y-1 pt-1">
            <strong class="text-[10px] text-slate-400 uppercase">Risk Factors:</strong>
            ${(s.risk_factors || []).map(r => `<div class="text-red-300 font-medium">• ${escapeHtml(r)}</div>`).join('')}
          </div>
        </div>
      `;
    });

    html += `</div></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400">Failed to load at-risk report: ${err.message}</div>`;
  }
};

window.filterStudentTable = function(query) {
  const q = (query || '').toLowerCase().trim();
  const rows = document.querySelectorAll('.student-row');
  rows.forEach(r => {
    const text = r.getAttribute('data-search') || '';
    if (!q || text.includes(q)) {
      r.style.display = '';
    } else {
      r.style.display = 'none';
    }
  });
};

window.loadStudentManager = async function() {
  const container = document.getElementById('student-manager-container');
  if (!container) return;
  container.innerHTML = '<div class="p-6 text-center text-slate-400"><div class="inline-block animate-spin rounded-full h-5 w-5 border-b-2 border-sky-400 mb-2"></div><br/>Loading student registry from database...</div>';

  try {
    const res = await adminFetch('/api/admin/students');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.students || data.students.length === 0) {
      container.innerHTML = `
        <div class="p-8 rounded-xl bg-slate-800/40 border border-slate-700 text-center space-y-3">
          <p class="text-slate-400 text-xs">No students currently exist in the database.</p>
          <button onclick="window.switchAdminTab('upload')" class="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold transition">
            Go to Upload Tab to Ingest Students (Excel / PDF)
          </button>
        </div>
      `;
      return;
    }

    let html = `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-800/60 p-3 rounded-xl border border-slate-700">
          <div class="flex items-center gap-2">
            <span class="px-3 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-xs border border-emerald-500/30">
              Total Students: ${data.students.length}
            </span>
            <span class="text-xs text-slate-400 hidden sm:inline">All profiles synced with Cloud Database</span>
          </div>
          <input type="text" id="student-search-box" oninput="window.filterStudentTable(this.value)" placeholder="Search by Name, Reg No or Father Name..." class="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 w-72 focus:outline-none focus:border-sky-500" />
        </div>

        <div class="rounded-xl border border-slate-700 overflow-x-auto bg-slate-800/40 max-h-[600px] overflow-y-auto">
          <table class="w-full text-left text-xs text-slate-300 whitespace-nowrap">
            <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700 sticky top-0 z-10 shadow-sm">
              <tr>
                <th class="py-2.5 px-3 min-w-[40px]">#</th>
                <th class="py-2.5 px-3 min-w-[130px] whitespace-nowrap">Reg No</th>
                <th class="py-2.5 px-3 min-w-[150px] whitespace-nowrap">Student Name</th>
                <th class="py-2.5 px-3 min-w-[150px] whitespace-nowrap">Father's Name</th>
                <th class="py-2.5 px-3 min-w-[120px] whitespace-nowrap">Student Contact</th>
                <th class="py-2.5 px-3 min-w-[120px] whitespace-nowrap">Father's Contact</th>
                <th class="py-2.5 px-2 text-center min-w-[120px] whitespace-nowrap">Batch / Program</th>
                <th class="py-2.5 px-2 text-center min-w-[50px] whitespace-nowrap">Sem</th>
                <th class="py-2.5 px-3 min-w-[80px] whitespace-nowrap">Status</th>
                <th class="py-2.5 px-3 text-right min-w-[120px] whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-700/50">
    `;

    data.students.forEach((s, idx) => {
      const searchData = `${s.name} ${s.registration_no} ${s.father_name || ''} ${s.phone || ''} ${s.father_phone || ''}`.toLowerCase();
      html += `
        <tr class="hover:bg-slate-800/40 student-row" data-search="${escapeHtml(searchData)}">
          <td class="py-2.5 px-3 text-slate-500 whitespace-nowrap">${idx + 1}</td>
          <td class="py-2.5 px-3 font-bold text-sky-400 font-mono whitespace-nowrap">${escapeHtml(s.registration_no)}</td>
          <td class="py-2.5 px-3 font-semibold text-white whitespace-nowrap">${escapeHtml(s.name)}</td>
          <td class="py-2.5 px-3 text-slate-300 whitespace-nowrap">${escapeHtml(s.father_name || '—')}</td>
          <td class="py-2.5 px-3 text-sky-300 font-mono font-medium whitespace-nowrap">${escapeHtml(s.phone || '—')}</td>
          <td class="py-2.5 px-3 text-emerald-300 font-mono font-medium whitespace-nowrap">${escapeHtml(s.father_phone || '—')}</td>
          <td class="py-2.5 px-2 text-center text-slate-300 whitespace-nowrap">${escapeHtml(s.batch || '')} <span class="text-[10px] text-slate-400">(${escapeHtml(s.program_code)})</span></td>
          <td class="py-2.5 px-2 text-center font-bold text-slate-200 whitespace-nowrap">${s.current_semester || 1}</td>
          <td class="py-2.5 px-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">${escapeHtml(s.status || 'Active')}</span></td>
          <td class="py-2.5 px-3 text-right whitespace-nowrap">
            <div class="flex justify-end items-center gap-1.5">
              <button type="button" onclick="window.promptEditStudent(${s.id})" class="px-2.5 py-1 bg-sky-600/20 hover:bg-sky-600 text-sky-300 hover:text-white rounded text-[11px] font-semibold border border-sky-500/30 transition">
                Edit
              </button>
              <button type="button" onclick="window.handleDeleteStudent(${s.id}, '${escapeHtml(s.name).replace(/'/g, "\\'")}', '${escapeHtml(s.registration_no)}')" class="px-2.5 py-1 bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white rounded text-[11px] font-semibold border border-red-500/30 transition" title="Delete this student">
                Delete
              </button>
            </div>
          </td>
        </tr>
      `;
    });

    html += `</tbody></table></div></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 bg-red-950/30 border border-red-500/40 rounded-xl">Failed to load student registry: ${err.message}</div>`;
  }
};

window.promptEditStudent = async function(id) {
  try {
    const res = await adminFetch('/api/admin/students');
    const data = await res.json();
    const student = (data.students || []).find(s => s.id === id);
    if (!student) return alert('Student record not found.');

    document.getElementById('edit-student-id').value = student.id;
    document.getElementById('edit-modal-reg').innerText = `Registration: ${student.registration_no} (${student.program_code || 'BSCS'}, Batch ${student.batch || '2023'})`;
    document.getElementById('edit-student-name').value = student.name || '';
    document.getElementById('edit-father-name').value = student.father_name || '';
    document.getElementById('edit-student-phone').value = student.phone || '';
    document.getElementById('edit-father-phone').value = student.father_phone || '';
    document.getElementById('edit-student-email').value = student.email || '';
    document.getElementById('edit-current-semester').value = student.current_semester || 1;
    document.getElementById('edit-student-status').value = student.status || 'Active';

    const errBox = document.getElementById('edit-modal-error');
    if (errBox) errBox.classList.add('hidden');

    const modal = document.getElementById('student-edit-modal');
    if (modal) modal.classList.remove('hidden');
  } catch (err) {
    alert(`Could not open student edit modal: ${err.message}`);
  }
};

window.closeEditStudentModal = function() {
  const modal = document.getElementById('student-edit-modal');
  if (modal) modal.classList.add('hidden');
};

window.filterCoursesTable = function(query) {
  const q = (query || '').toLowerCase().trim();
  const rows = document.querySelectorAll('.course-catalog-row');
  let visible = 0;
  rows.forEach(r => {
    const text = r.getAttribute('data-search') || '';
    if (!q || text.includes(q)) {
      r.style.display = '';
      visible++;
    } else {
      r.style.display = 'none';
    }
  });
  const countEl = document.getElementById('courses-visible-count');
  if (countEl) countEl.innerText = `${visible} Courses`;
};

window.loadCoursesCatalog = async function() {
  const container = document.getElementById('courses-manager-container');
  if (!container) return;
  container.innerHTML = '<div class="p-6 text-center text-slate-400"><div class="inline-block animate-spin rounded-full h-5 w-5 border-b-2 border-indigo-400 mb-2"></div><br/>Loading active courses curriculum from MySQL...</div>';

  try {
    const res = await adminFetch('/api/admin/courses');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.courses || data.courses.length === 0) {
      container.innerHTML = `
        <div class="p-8 rounded-xl bg-slate-800/40 border border-slate-700 text-center space-y-3">
          <p class="text-slate-400 text-xs">No active courses registered in the system.</p>
        </div>
      `;
      return;
    }

    const totalCourses = data.courses.length;
    const departments = [...new Set(data.courses.map(c => c.department || 'Computer Science'))];

    let html = `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-800/60 p-4 rounded-xl border border-slate-700">
          <div class="flex items-center gap-2">
            <span id="courses-visible-count" class="px-3 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 font-bold text-xs border border-indigo-500/30">
              ${totalCourses} Courses
            </span>
            <span class="text-xs text-slate-400 hidden sm:inline">• ${departments.length} Academic Departments</span>
          </div>
          <input type="text" id="courses-search-box" oninput="window.filterCoursesTable(this.value)" placeholder="Search by Course Code, Title, or Dept..." class="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 w-72 focus:outline-none focus:border-indigo-500" />
        </div>

        <div class="rounded-xl border border-slate-700 overflow-x-auto bg-slate-800/40 max-h-[600px] overflow-y-auto">
          <table class="w-full text-left text-xs text-slate-300">
            <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700 sticky top-0 z-10 shadow-sm">
              <tr>
                <th class="py-2.5 px-3">#</th>
                <th class="py-2.5 px-3">Course Code</th>
                <th class="py-2.5 px-3">Course Title</th>
                <th class="py-2.5 px-2 text-center">Credit Hours</th>
                <th class="py-2.5 px-2 text-center">Teaching Load</th>
                <th class="py-2.5 px-3">Department</th>
                <th class="py-2.5 px-3">Prerequisite</th>
                <th class="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-700/50">
    `;

    data.courses.forEach((c, idx) => {
      const searchData = `${c.code} ${c.title} ${c.department || ''} ${c.prerequisite || ''}`.toLowerCase();
      html += `
        <tr class="hover:bg-slate-800/40 course-catalog-row" data-search="${escapeHtml(searchData)}">
          <td class="py-2.5 px-3 text-slate-500">${idx + 1}</td>
          <td class="py-2.5 px-3 font-bold text-indigo-400 font-mono">${escapeHtml(c.code)}</td>
          <td class="py-2.5 px-3 font-semibold text-white">${escapeHtml(c.title)}</td>
          <td class="py-2.5 px-2 text-center"><span class="px-2 py-0.5 rounded text-[11px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">${c.credit_hours || 3} CH</span></td>
          <td class="py-2.5 px-2 text-center text-slate-300 font-mono text-[11px]">${c.lecture_hours || 3}h Lec ${c.lab_hours ? `+ ${c.lab_hours}h Lab` : ''}</td>
          <td class="py-2.5 px-3 text-slate-300">${escapeHtml(c.department || 'Department of Computer Science')}</td>
          <td class="py-2.5 px-3 text-slate-400 italic">${escapeHtml(c.prerequisite || 'None')}</td>
          <td class="py-2.5 px-3 text-right">
            <button type="button" onclick="window.handleDeleteCourse('${escapeHtml(c.code)}', '${escapeHtml(c.title || '')}')" class="px-2 py-1 bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white rounded-lg text-xs font-semibold border border-red-500/30 transition">
              🗑️ Delete
            </button>
          </td>
        </tr>
      `;
    });

    html += `</tbody></table></div></div>`;
    container.innerHTML = html;
  } catch (err) {
    console.error('[Admin] Error loading courses catalog:', err);
    container.innerHTML = `<div class="p-6 text-center text-red-400 text-xs">Failed to load courses catalog: ${escapeHtml(err.message)}</div>`;
  }
};

window.loadAuditLogs = async function() {
  const container = document.getElementById('audit-logs-container');
  if (!container) return;
  container.innerHTML = '<div class="p-6 text-center text-slate-400"><div class="inline-block animate-spin rounded-full h-5 w-5 border-b-2 border-sky-400 mb-2"></div><br/>Loading audit log entries...</div>';

  try {
    const res = await adminFetch('/api/admin/audit-logs');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    if (!data.logs || data.logs.length === 0) {
      container.innerHTML = '<div class="p-6 text-center text-slate-500 text-xs">No audit logs recorded yet.</div>';
      return;
    }

    let html = `
      <div class="rounded-xl border border-slate-700 overflow-x-auto bg-slate-800/40 max-h-[600px] overflow-y-auto">
        <table class="w-full text-left text-xs text-slate-300">
          <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700 sticky top-0 z-10 shadow-sm">
            <tr>
              <th class="py-2.5 px-3">Timestamp</th>
              <th class="py-2.5 px-3">Admin</th>
              <th class="py-2.5 px-3">Action</th>
              <th class="py-2.5 px-3">Target</th>
              <th class="py-2.5 px-3">Details</th>
              <th class="py-2.5 px-3">IP Address</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-700/50">
    `;

    data.logs.forEach(l => {
      html += `
        <tr class="hover:bg-slate-800/30">
          <td class="py-2 px-3 text-slate-400">${new Date(l.created_at).toLocaleString()}</td>
          <td class="py-2 px-3 font-semibold text-sky-300">${escapeHtml(l.admin_username)}</td>
          <td class="py-2 px-3 font-bold text-slate-200">${escapeHtml(l.action)}</td>
          <td class="py-2 px-3 text-slate-400">${escapeHtml(l.target_table || '—')} #${l.target_id || ''}</td>
          <td class="py-2 px-3 text-slate-300">${escapeHtml(l.details || '—')}</td>
          <td class="py-2 px-3 text-slate-500 font-mono">${escapeHtml(l.ip_address || '—')}</td>
        </tr>
      `;
    });

    html += `</tbody></table></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400">Failed to load audit logs: ${err.message}</div>`;
  }
};

window.loadAdminDashboardStats = async function() {
  try {
    if (window.loadDbStatus) window.loadDbStatus();
    const res = await adminFetch('/api/admin/stats');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const sEl = document.getElementById('stat-students-count');
    const uEl = document.getElementById('stat-uploads-count');
    const cEl = document.getElementById('stat-courses-count');
    const aEl = document.getElementById('stat-atrisk-count');

    if (sEl) sEl.innerText = data.counts.students;
    if (uEl) uEl.innerText = data.counts.uploads;
    if (cEl) cEl.innerText = data.counts.courses;
    if (aEl) aEl.innerText = data.counts.atRiskStudents;

    if (window.loadUploadHistory) window.loadUploadHistory();
  } catch (err) {
    console.error('Failed to load stats:', err);
  }
};

window.loadUploadHistory = async function() {
  try {
    const res = await adminFetch('/api/admin/upload/history');
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    const tbody = document.getElementById('upload-history-tbody');
    if (!tbody) return;

    if (!data.uploads || data.uploads.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500 text-xs">No upload history found.</td></tr>`;
      return;
    }

    let html = '';
    data.uploads.forEach(u => {
      const isDeleted = u.status === 'deleted';
      const isConfirmed = u.status === 'confirmed';
      html += `
        <tr class="hover:bg-slate-800/40 text-xs text-slate-300">
          <td class="py-2.5 px-3 font-semibold text-slate-200">${escapeHtml(u.original_filename)}</td>
          <td class="py-2.5 px-3 text-slate-400">${escapeHtml(u.instruction || 'None')}</td>
          <td class="py-2.5 px-3 uppercase text-sky-400 font-bold">
            ${escapeHtml(u.detected_type || u.file_type)}
            ${u.batch ? `<span class="ml-1.5 px-1.5 py-0.5 rounded bg-[#E6B956]/20 text-[#E6B956] border border-[#E6B956]/40 text-[10px] font-bold normal-case">Batch ${escapeHtml(String(u.batch))}</span>` : ''}
          </td>
          <td class="py-2.5 px-3">${new Date(u.created_at).toLocaleString()}</td>
          <td class="py-2.5 px-3">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${isDeleted ? 'bg-red-500/20 text-red-400 border border-red-500/30' : (isConfirmed ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/20 text-amber-400 border border-amber-500/30')}">
              ${(u.status || 'preview').toUpperCase()} (${u.record_count} records)
            </span>
          </td>
          <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
            ${!isDeleted ? `
              <button onclick="window.openUploadExplorer(${u.id})" class="px-2.5 py-1 bg-[#0B4A78]/30 hover:bg-[#0B4A78] text-sky-300 hover:text-white rounded text-[11px] font-semibold transition border border-[#0B4A78]/50">
                👁️ Open / Explore
              </button>
              <button onclick="window.handleDeleteUpload(${u.id})" class="px-2.5 py-1 bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white rounded text-[11px] font-semibold transition border border-red-500/30">
                Rollback / Delete
              </button>
            ` : '<span class="text-slate-500 text-[11px]">Purged</span>'}
          </td>
        </tr>
      `;
    });
    tbody.innerHTML = html;
  } catch (err) {
    console.error('Failed to load history:', err);
  }
};

// ============================================================================
// LIFECYCLE & EVENT LISTENERS
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  checkAdminSession();
  setupAdminEventListeners();
  if (window.loadDbStatus) window.loadDbStatus();
  // Poll DB status every 30s to keep dot real-time
  setInterval(() => {
    if (window.loadDbStatus) window.loadDbStatus();
  }, 30000);
});

function initTheme() {
  const applyAdminTheme = (theme) => {
    if (theme === 'light') {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
      localStorage.setItem('gtiu_theme', 'light');
    } else {
      document.documentElement.classList.remove('light');
      document.documentElement.classList.add('dark');
      localStorage.setItem('gtiu_theme', 'dark');
    }

    const iconSpan = document.getElementById('theme-icon');
    const labelSpan = document.getElementById('theme-label');
    const toggleBtn = document.getElementById('theme-toggle-btn');
    if (iconSpan) {
      if (theme === 'light') {
        iconSpan.innerHTML = `<svg class="w-4 h-4 text-amber-300" fill="currentColor" viewBox="0 0 20 20"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z"/></svg>`;
        if (labelSpan) labelSpan.innerText = 'Light';
        if (toggleBtn) toggleBtn.title = 'Active: Light Mode. Click to switch to Dark Mode.';
      } else {
        iconSpan.innerHTML = `<svg class="w-4 h-4 text-amber-400" fill="currentColor" viewBox="0 0 20 20"><path d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0zm-.464 4.95l.707.707a1 1 0 001.414-1.414l-.707-.707a1 1 0 00-1.414 1.414zm2.12-10.607a1 1 0 010 1.414l-.706.707a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 0zM17 11a1 1 0 100-2h-1a1 1 0 100 2h1zm-7 4a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM5.05 6.464A1 1 0 106.465 5.05l-.708-.707a1 1 0 00-1.414 1.414l.707.707zm1.414 8.486l-.707.707a1 1 0 01-1.414-1.414l.707-.707a1 1 0 011.414 1.414zM4 11a1 1 0 100-2H3a1 1 0 000 2h1z"/></svg>`;
        if (labelSpan) labelSpan.innerText = 'Dark';
        if (toggleBtn) toggleBtn.title = 'Active: Dark Mode. Click to switch to Light Mode.';
      }
    }
  };

  const saved = localStorage.getItem('gtiu_theme') || 'dark';
  applyAdminTheme(saved);

  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn && !toggleBtn._themeWired) {
    toggleBtn._themeWired = true;
    toggleBtn.addEventListener('click', () => {
      const isDark = document.documentElement.classList.contains('dark');
      applyAdminTheme(isDark ? 'light' : 'dark');
    });
  }
}

async function checkAdminSession() {
  try {
    const res = await fetch('/api/admin/me', { headers: { 'Accept': 'application/json' } });
    const data = await res.json();
    if (data.authenticated && data.admin) {
      currentAdmin = data.admin;
      showAdminDashboard();
      if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
    } else {
      showAdminLogin();
    }
  } catch (err) {
    showAdminLogin();
  }
}

function showAdminLogin() {
  currentAdmin = null;
  const loginView = document.getElementById('admin-login-view');
  const dashView = document.getElementById('admin-dashboard-view');
  const navUser = document.getElementById('admin-nav-user');
  const logoutBtn = document.getElementById('admin-logout-btn');
  const settingsBtn = document.getElementById('settings-btn');
  if (loginView) loginView.classList.remove('hidden');
  if (dashView) dashView.classList.add('hidden');
  if (navUser) navUser.classList.add('hidden');
  if (logoutBtn) logoutBtn.classList.add('hidden');
  if (settingsBtn) settingsBtn.classList.add('hidden');
}

function showAdminDashboard() {
  const loginView = document.getElementById('admin-login-view');
  const dashView = document.getElementById('admin-dashboard-view');
  const navUser = document.getElementById('admin-nav-user');
  const logoutBtn = document.getElementById('admin-logout-btn');
  const settingsBtn = document.getElementById('settings-btn');
  if (loginView) loginView.classList.add('hidden');
  if (dashView) dashView.classList.remove('hidden');
  if (navUser) {
    navUser.classList.remove('hidden');
    navUser.innerText = currentAdmin?.username || 'Admin';
  }
  if (logoutBtn) logoutBtn.classList.remove('hidden');
  if (settingsBtn) settingsBtn.classList.remove('hidden');

  // Load live DB status
  if (window.loadDbStatus) window.loadDbStatus();

  // Default to upload tab for easy data entry
  window.switchAdminTab('upload');
}

async function handleFileUpload(e) {
  e.preventDefault();
  const fileInput = document.getElementById('upload-file-input');
  const instructionInput = document.getElementById('upload-instruction-input');
  const statusBox = document.getElementById('upload-status-box');
  const previewArea = document.getElementById('upload-preview-area');

  if (!fileInput.files || fileInput.files.length === 0) {
    alert('Please select a file (PDF, Excel, Word, or PowerPoint).');
    return;
  }

  const formData = new FormData();
  formData.append('file', fileInput.files[0]);
  formData.append('instruction', instructionInput ? instructionInput.value : '');

  statusBox.classList.remove('hidden');
  statusBox.innerHTML = `
    <div class="flex items-center gap-3 text-sky-400 text-xs">
      <div class="animate-spin rounded-full h-4 w-4 border-b-2 border-sky-400"></div>
      <span>Extracting student names, father names & contact numbers with Institutional Ingestion Engine...</span>
    </div>
  `;
  if (previewArea) previewArea.classList.add('hidden');

  try {
    const res = await adminFetch('/api/admin/upload', {
      method: 'POST',
      body: formData
    });
    const data = await res.json();

    if (!data.success) {
      statusBox.innerHTML = `<span class="text-red-400 text-xs">Extraction Failed: ${data.error}</span>`;
      return;
    }

    statusBox.classList.add('hidden');
    renderPreviewTable(data);
  } catch (err) {
    statusBox.innerHTML = `<span class="text-red-400 text-xs">Upload error: ${err.message}</span>`;
  }
}

function renderPreviewTable(data) {
  currentPreviewUploadId = data.uploadId;
  currentPreviewRecords = Array.isArray(data.records) ? data.records : [];
  currentPreviewType = data.detectedType || 'marks';
  currentRawTextPreview = typeof data.rawTextPreview === 'string' ? data.rawTextPreview : '';
  currentFileMeta = data.fileMeta || null;
  currentPreviewColumns = data.columns || null;
  currentPreviewFilename = data.filename || currentPreviewFilename || 'Uploaded File';
  currentPreviewStatus = data.status || 'preview';
  currentPreviewBatch = String(data.batch || (currentPreviewRecords[0] && currentPreviewRecords[0].batch) || '').trim();

  const previewArea = document.getElementById('upload-preview-area');
  const tableContainer = document.getElementById('preview-table-container');
  const summaryText = document.getElementById('preview-summary-text');
  const metaBadges = document.getElementById('preview-meta-badges');
  const successContainer = document.getElementById('commit-success-container');
  const rawPanel = document.getElementById('raw-file-explorer-panel');
  const rawSearch = document.getElementById('raw-explorer-search');
  if (successContainer) successContainer.innerHTML = '';
  if (rawSearch) rawSearch.value = '';
  window.filterRawExplorerText('');
  if (rawPanel && currentPreviewRecords.length === 0 && currentRawTextPreview) {
    rawPanel.classList.remove('hidden');
  }

  const confirmBtn = document.getElementById('confirm-upload-btn');
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.setAttribute('data-upload-id', data.uploadId);
    confirmBtn.className = 'px-6 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-lg shadow-red-900/50 flex items-center gap-2 cursor-pointer';
    const actionLabel = currentPreviewStatus === 'confirmed'
      ? 'Save Edited Changes to Database'
      : 'Confirm &amp; Commit to Database';
    confirmBtn.innerHTML = `
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/></svg>
      <span id="confirm-btn-label">${actionLabel}</span>
    `;
  }

  const indDot = document.getElementById('preview-indicator-dot');
  if (indDot) indDot.className = currentPreviewStatus === 'confirmed' ? 'w-3 h-3 rounded-full bg-emerald-400' : 'w-3 h-3 rounded-full bg-red-500 animate-pulse';
  const hText = document.getElementById('preview-heading-text');
  if (hText) {
    hText.innerText = currentPreviewStatus === 'confirmed'
      ? `File Explorer: ${currentPreviewFilename} (Review / Edit & Save Changes)`
      : 'Extracted Data Preview (Review, Edit & Click Confirm to Commit to Database)';
  }

  if (previewArea) {
    previewArea.setAttribute('data-upload-id', data.uploadId);
  }
  localStorage.setItem('gtiu_current_upload_id', data.uploadId);

  let warningsHtml = '';
  if (data.warnings && data.warnings.length > 0) {
    warningsHtml = `
      <div class="mt-2 p-3 rounded-xl bg-amber-950/70 border border-amber-500/50 text-amber-200 text-xs flex items-center gap-2">
        <svg class="w-4 h-4 text-amber-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        <span>${data.warnings.map(escapeHtml).join('<br>')}</span>
      </div>
    `;
  }

  if (summaryText) {
    summaryText.dataset.rawSummary = data.summary || '';
    const maxBatchYear = ((window.GU_LIVE_TIME && window.GU_LIVE_TIME.getYear()) || new Date().getFullYear()) + 1;
    const batchPresets = [];
    for (let y = 2022; y <= Math.max(maxBatchYear, 2027); y++) {
      batchPresets.push(String(y));
    }
    if (currentPreviewBatch && !batchPresets.includes(currentPreviewBatch)) batchPresets.unshift(currentPreviewBatch);
    const batchOptionsHtml = [
      `<option value="" ${!currentPreviewBatch ? 'selected' : ''}>Auto / Shared</option>`,
      ...batchPresets.map(b => `<option value="${escapeHtml(b)}" ${currentPreviewBatch === b ? 'selected' : ''}>Batch ${escapeHtml(b)}</option>`)
    ].join('');
    summaryText.innerHTML = `
      <strong>File:</strong> <span class="text-white font-semibold">${escapeHtml(currentPreviewFilename)}</span> |
      <strong>Detected Type:</strong> <span class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold">${escapeHtml(String(currentPreviewType).toUpperCase())}</span> |
      <strong>Target Batch:</strong> <select id="preview-target-batch-select" onchange="window.setPreviewTargetBatch(this.value)" class="inline-block bg-slate-900 border border-[#E6B956]/60 rounded px-2 py-0.5 text-xs font-bold text-[#E6B956] ml-1">${batchOptionsHtml}</select> |
      <strong>Records Extracted:</strong> ${currentPreviewRecords.length} |
      <span class="text-slate-400">${escapeHtml(data.summary || '')}</span>
      ${warningsHtml}
    `;
  }

  if (metaBadges) {
    const badges = [];
    if (data.fileType) badges.push(`Format: ${String(data.fileType).toUpperCase()}`);
    if (currentFileMeta?.pageCount) badges.push(`Pages: ${currentFileMeta.pageCount}`);
    if (currentFileMeta?.sheetCount) badges.push(`Sheets: ${currentFileMeta.sheetCount}`);
    if (currentFileMeta?.extractorUsed && currentFileMeta.extractorUsed !== 'none') badges.push(`Parser: ${currentFileMeta.extractorUsed}`);
    if (currentRawTextPreview) badges.push(`Extracted Text: ${currentRawTextPreview.length.toLocaleString()} chars`);
    metaBadges.innerHTML = badges.map(b => `<span class="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] text-slate-300 font-mono">${escapeHtml(b)}</span>`).join('');
  }
  const metaLabel = document.getElementById('raw-explorer-meta-label');
  if (metaLabel) {
    metaLabel.textContent = currentRawTextPreview ? `(${currentRawTextPreview.split(/\r?\n/).length} lines)` : '(Empty)';
  }

  const tLower = String(currentPreviewType).toLowerCase();
  const hasExamSlipRows = tLower === 'exam_slips' || tLower === 'exam_hall_slips' || tLower === 'admit_cards' ||
    (currentPreviewRecords.length > 0 && Array.isArray(currentPreviewRecords[0].schedule));
  const hasMultiCourseMarks = !hasExamSlipRows && tLower === 'marks' &&
    currentPreviewRecords.length > 0 && Array.isArray(currentPreviewRecords[0].courses) && currentPreviewRecords[0].courses.length > 0;

  let html = '';

  if (currentPreviewRecords.length === 0) {
    html = `
      <div class="p-8 text-center text-slate-400 text-xs space-y-2">
        <p class="text-amber-300 font-semibold">No tabular records were matched in this file.</p>
        <p>Use <strong class="text-white">View Extracted File Content</strong> above to inspect raw extracted text or click <strong class="text-emerald-300">+ Add Row</strong> to enter rows manually.</p>
      </div>
    `;
    tableContainer.innerHTML = html;
    previewArea.classList.remove('hidden');
    return;
  }

  if (tLower === 'students' || tLower === 'student_list') {
    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2 px-3">Reg No</th>
            <th class="py-2 px-3">Student Name</th>
            <th class="py-2 px-3">Father's Name</th>
            <th class="py-2 px-3">Student Contact</th>
            <th class="py-2 px-3">Father's Contact</th>
            <th class="py-2 px-2 text-center">Program</th>
            <th class="py-2 px-3">Validation</th>
            <th class="py-2 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      html += `
        <tr class="hover:bg-slate-800/40">
          <td class="py-2 px-3">
            <input type="text" value="${escapeHtml(r.registration_no || '')}" onchange="window.updatePreviewRow(${idx}, 'registration_no', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-sky-300 font-semibold w-28" />
          </td>
          <td class="py-2 px-3">
            <input type="text" value="${escapeHtml(r.student_name || r.name || '')}" onchange="window.updatePreviewRow(${idx}, 'student_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-white font-medium w-36" />
          </td>
          <td class="py-2 px-3">
            <input type="text" value="${escapeHtml(r.father_name || '')}" onchange="window.updatePreviewRow(${idx}, 'father_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-300 w-36" />
          </td>
          <td class="py-2 px-3">
            <input type="text" value="${escapeHtml(r.phone || r.student_phone || '')}" onchange="window.updatePreviewRow(${idx}, 'phone', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-sky-400 font-mono w-32" />
          </td>
          <td class="py-2 px-3">
            <input type="text" value="${escapeHtml(r.father_phone || r.guardian_phone || '')}" onchange="window.updatePreviewRow(${idx}, 'father_phone', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-emerald-400 font-mono w-32" />
          </td>
          <td class="py-2 px-2 text-center">
            <input type="text" value="${escapeHtml(r.program_code || 'BSCS')}" onchange="window.updatePreviewRow(${idx}, 'program_code', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-16" />
          </td>
          <td class="py-2 px-3 text-xs">
            <span class="preview-validation-badge text-emerald-400 font-semibold">Ready</span>
          </td>
          <td class="py-2 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold">✏️</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  } else if (hasExamSlipRows) {
    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2.5 px-3">Reg No</th>
            <th class="py-2.5 px-3">Roll No</th>
            <th class="py-2.5 px-3">Student Name</th>
            <th class="py-2.5 px-3">Father Name</th>
            <th class="py-2.5 px-2 text-center">Sem</th>
            <th class="py-2.5 px-3">Exam Venue</th>
            <th class="py-2.5 px-3">Scheduled Papers</th>
            <th class="py-2.5 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      const papers = (Array.isArray(r.schedule) && r.schedule.length) ? r.schedule : (Array.isArray(r.courses) ? r.courses : []);
      const codesPreview = papers.map(p => `${p.course_code} (${p.date})`).slice(0, 3).join(', ');
      html += `
        <tr class="hover:bg-slate-800/40">
          <td class="py-2.5 px-3 font-semibold text-sky-400 font-mono">
            <input type="text" value="${escapeHtml(r.registration_no || '')}" onchange="window.updatePreviewRow(${idx}, 'registration_no', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-sky-300 font-semibold w-24" />
          </td>
          <td class="py-2.5 px-3 font-mono text-amber-300">
            <input type="text" value="${escapeHtml(r.roll_number || '')}" onchange="window.updatePreviewRow(${idx}, 'roll_number', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-amber-300 w-24" />
          </td>
          <td class="py-2.5 px-3 font-medium text-white">
            <input type="text" value="${escapeHtml(r.student_name || '')}" onchange="window.updatePreviewRow(${idx}, 'student_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-200 w-32" />
          </td>
          <td class="py-2.5 px-3 text-slate-300">
            <input type="text" value="${escapeHtml(r.father_name || '')}" onchange="window.updatePreviewRow(${idx}, 'father_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-200 w-32" />
          </td>
          <td class="py-2.5 px-2 text-center font-bold text-amber-300">
            <input type="text" value="${escapeHtml(String(r.semester_number || r.semester || 8))}" onchange="window.updatePreviewRow(${idx}, 'semester', this.value); window.updatePreviewRow(${idx}, 'semester_number', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-12" />
          </td>
          <td class="py-2.5 px-3 text-slate-300">
            <input type="text" value="${escapeHtml(r.exam_venue || 'Sheikhupura Campus - Examination Hall')}" onchange="window.updatePreviewRow(${idx}, 'exam_venue', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-200 w-48" />
          </td>
          <td class="py-2.5 px-3 text-xs">
            <button type="button" onclick="window.editPreviewRecord(${idx})" title="Click to inspect & edit papers" class="text-left px-2.5 py-1 rounded bg-teal-950/80 hover:bg-teal-900 text-teal-300 border border-teal-500/40 font-semibold transition">
              📅 ${papers.length} Paper(s) ${codesPreview ? `<span class="text-[10px] text-teal-200/80 block font-mono">${escapeHtml(codesPreview)}${papers.length > 3 ? '…' : ''}</span>` : ''}
            </button>
          </td>
          <td class="py-2.5 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold shadow">✏️ Edit</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  } else if (hasMultiCourseMarks) {
    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2.5 px-3">Reg No</th>
            <th class="py-2.5 px-3">Student Name</th>
            <th class="py-2.5 px-3">Father Name</th>
            <th class="py-2.5 px-2 text-center">Sem</th>
            <th class="py-2.5 px-3">Enrolled Courses &amp; Grades</th>
            <th class="py-2.5 px-2 text-center">SGPA</th>
            <th class="py-2.5 px-3">Validation</th>
            <th class="py-2.5 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      const coursesBadges = (r.courses || []).map(c => `
        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-950/80 border border-blue-600/40 text-blue-200 text-[11px] font-mono mr-1 mb-1">
          <span class="font-bold text-sky-300">${escapeHtml(c.course_code)}:</span>
          <span>${c.marks}</span>
          <span class="px-1 rounded bg-blue-800/80 text-[10px] font-bold text-white">${escapeHtml(c.grade || '-')}</span>
        </span>
      `).join('');

      html += `
        <tr class="hover:bg-slate-800/40">
          <td class="py-2.5 px-3 font-semibold text-sky-400 font-mono">${escapeHtml(r.registration_no || '')}</td>
          <td class="py-2.5 px-3 font-medium text-white">${escapeHtml(r.student_name || '')}</td>
          <td class="py-2.5 px-3 text-slate-300">${escapeHtml(r.father_name || '')}</td>
          <td class="py-2.5 px-2 text-center font-bold text-amber-300">${r.semester_number || 1}</td>
          <td class="py-2.5 px-3"><div class="flex flex-wrap max-w-xl">${coursesBadges}</div></td>
          <td class="py-2.5 px-2 text-center font-bold text-emerald-400 font-mono text-xs">${r.gpa !== null && r.gpa !== undefined ? Number(r.gpa).toFixed(2) : '-'}</td>
          <td class="py-2.5 px-3 text-xs">
            <span class="preview-validation-badge px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1 font-semibold">
              <span>${(r.courses || []).length} Subjects</span>
            </span>
          </td>
          <td class="py-2.5 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold shadow">✏️ Edit</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  } else if (tLower === 'attendance') {
    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2 px-3">Reg No</th>
            <th class="py-2 px-3">Student Name</th>
            <th class="py-2 px-3">Course</th>
            <th class="py-2 px-2 text-center">Held</th>
            <th class="py-2 px-2 text-center">Present</th>
            <th class="py-2 px-2 text-center">Absent</th>
            <th class="py-2 px-2 text-center">Att %</th>
            <th class="py-2 px-3">Monthly Breakdown</th>
            <th class="py-2 px-3">Validation</th>
            <th class="py-2 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      const held = Number(r.attendance_held ?? r.total_classes_held ?? 0);
      const present = Number(r.attendance_present ?? r.total_classes_attended ?? 0);
      const absent = Number(r.attendance_absent ?? Math.max(0, held - present));
      const pct = held > 0 ? ((present / held) * 100).toFixed(1) : Number(r.attendance_percentage ?? r.percentage ?? 0).toFixed(1);
      const monthlyBadges = Array.isArray(r.monthly_breakdown) && r.monthly_breakdown.length > 0
        ? r.monthly_breakdown.map(m => `<span class="inline-block px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono ${Number(m.percentage) < 75 ? 'text-red-300 border-red-500/40' : 'text-emerald-300 border-emerald-500/30'}">${escapeHtml(m.month || m.monthKey)}: ${escapeHtml(String(m.percentage))}%</span>`).join(' ')
        : (r.month_key ? `<span class="text-[11px] text-slate-400 font-mono">${escapeHtml(r.month_key)}</span>` : `<span class="text-[11px] text-slate-500">—</span>`);
      const hasFlags = r.flags && r.flags.length > 0;
      html += `
        <tr class="hover:bg-slate-800/40">
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.registration_no || '')}" onchange="window.updatePreviewRow(${idx}, 'registration_no', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-sky-300 w-24" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.student_name || '')}" onchange="window.updatePreviewRow(${idx}, 'student_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-white w-28" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.course_code || data.courseCode || '')}" onchange="window.updatePreviewRow(${idx}, 'course_code', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-amber-300 w-20" /></td>
          <td class="py-2 px-2 text-center"><input type="number" value="${held}" onchange="window.updatePreviewRow(${idx}, 'attendance_held', Number(this.value))" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-14" /></td>
          <td class="py-2 px-2 text-center"><input type="number" value="${present}" onchange="window.updatePreviewRow(${idx}, 'attendance_present', Number(this.value))" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-14" /></td>
          <td class="py-2 px-2 text-center font-mono text-rose-300 font-bold">${absent}</td>
          <td class="py-2 px-2 text-center font-bold ${Number(pct) < 75 ? 'text-red-400' : 'text-emerald-400'}">${pct}%</td>
          <td class="py-2 px-3 max-w-xs space-x-1 space-y-1">${monthlyBadges}</td>
          <td class="py-2 px-3 text-xs">${hasFlags ? `<span class="preview-validation-badge text-amber-400">${escapeHtml(r.flags.join('; '))}</span>` : '<span class="preview-validation-badge text-emerald-400">Ready</span>'}</td>
          <td class="py-2 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold">✏️</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  } else if (tLower === 'timetable') {
    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2 px-2 text-center">#</th>
            <th class="py-2 px-3">Day</th>
            <th class="py-2 px-3">Time Slot</th>
            <th class="py-2 px-3">Code</th>
            <th class="py-2 px-3">Course Title</th>
            <th class="py-2 px-3">Room / Lab</th>
            <th class="py-2 px-3">Session / Instructor</th>
            <th class="py-2 px-2 text-center">Sem</th>
            <th class="py-2 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      html += `
        <tr class="hover:bg-slate-800/40">
          <td class="py-2 px-2 text-center text-slate-500 font-mono">${idx + 1}</td>
          <td class="py-2 px-3">
            <select onchange="window.updatePreviewRow(${idx}, 'day', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-[#E6B956] font-bold w-28">
              ${['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map(d =>
                `<option value="${d}" ${(r.day || r.day_of_week) === d ? 'selected' : ''}>${d}</option>`
              ).join('')}
            </select>
          </td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.time_slot || r.time || '')}" onchange="window.updatePreviewRow(${idx}, 'time_slot', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 font-mono w-36" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.course_code || '')}" onchange="window.updatePreviewRow(${idx}, 'course_code', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-sky-300 font-bold font-mono w-20" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.course_name || r.course_title || '')}" onchange="window.updatePreviewRow(${idx}, 'course_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-white w-44" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.room || r.venue || '')}" onchange="window.updatePreviewRow(${idx}, 'room', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-emerald-300 w-32" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.instructor || r.teacher_name || '')}" onchange="window.updatePreviewRow(${idx}, 'instructor', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-slate-300 w-36" /></td>
          <td class="py-2 px-2 text-center"><input type="number" min="1" max="12" value="${Number(r.semester_number || r.semester || 8)}" onchange="window.updatePreviewRow(${idx}, 'semester_number', Number(this.value)); window.updatePreviewRow(${idx}, 'semester', Number(this.value))" class="bg-slate-800 border border-slate-700 rounded px-1 py-1 text-xs text-center w-14 font-bold text-[#E6B956]" /></td>
          <td class="py-2 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold">✏️</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  } else if (tLower === 'registered_courses' || tLower === 'courses' || tLower === 'raw_table') {
    const sample = currentPreviewRecords[0] || {};
    const skipKeys = new Set(['flags', 'needsReview', 'hasErrors', 'student_id', '_row_index', 'confidence']);
    const cols = Array.isArray(currentPreviewColumns) && currentPreviewColumns.length
      ? currentPreviewColumns
      : Object.keys(sample).filter(k => !skipKeys.has(k)).map(k => ({
          key: k,
          label: k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
        }));

    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2 px-2 text-center">#</th>
            ${cols.map(c => `<th class="py-2 px-3 whitespace-nowrap">${escapeHtml(c.label)}</th>`).join('')}
            <th class="py-2 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      html += `
        <tr class="hover:bg-slate-800/40">
          <td class="py-2 px-2 text-center text-slate-500 font-mono">${idx + 1}</td>
          ${cols.map(c => {
            const v = r[c.key] ?? '';
            const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
            return `<td class="py-2 px-3"><input type="text" value="${escapeHtml(valStr)}" onchange="window.updatePreviewRow(${idx}, '${escapeHtml(c.key)}', this.value)" class="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 min-w-[90px] w-full" /></td>`;
          }).join('')}
          <td class="py-2 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold">✏️</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  } else {
    // Single-Course Marks Table
    html = `
      <table class="w-full text-left text-xs text-slate-300">
        <thead class="bg-slate-900 text-slate-400 font-bold border-b border-slate-700">
          <tr>
            <th class="py-2 px-3">Reg No</th>
            <th class="py-2 px-3">Student Name</th>
            <th class="py-2 px-3">Father Name</th>
            <th class="py-2 px-2 text-center">Assign</th>
            <th class="py-2 px-2 text-center">Quiz</th>
            <th class="py-2 px-2 text-center">Mid</th>
            <th class="py-2 px-2 text-center">Final</th>
            <th class="py-2 px-2 text-center">Total</th>
            <th class="py-2 px-3">Validation</th>
            <th class="py-2 px-3 text-center">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-700/60">
    `;

    currentPreviewRecords.forEach((r, idx) => {
      const hasFlags = r.flags && r.flags.length > 0;
      const hasImpossible = r.flags && r.flags.some(f => f.includes('Impossible'));
      const rowBg = hasImpossible ? 'bg-red-950/30' : (hasFlags ? 'bg-amber-950/20' : 'hover:bg-slate-800/40');

      html += `
        <tr class="${rowBg}">
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.registration_no || '')}" onchange="window.updatePreviewRow(${idx}, 'registration_no', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-sky-300 font-semibold w-28" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.student_name || '')}" onchange="window.updatePreviewRow(${idx}, 'student_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-200 w-28" /></td>
          <td class="py-2 px-3"><input type="text" value="${escapeHtml(r.father_name || '')}" onchange="window.updatePreviewRow(${idx}, 'father_name', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-200 w-28" /></td>
          <td class="py-2 px-2 text-center"><input type="number" step="0.5" value="${r.assignment_marks || 0}" onchange="window.updatePreviewRow(${idx}, 'assignment_marks', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-14" /></td>
          <td class="py-2 px-2 text-center"><input type="number" step="0.5" value="${r.quiz_marks || 0}" onchange="window.updatePreviewRow(${idx}, 'quiz_marks', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-14" /></td>
          <td class="py-2 px-2 text-center"><input type="number" step="0.5" value="${r.mid_marks || 0}" onchange="window.updatePreviewRow(${idx}, 'mid_marks', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-14" /></td>
          <td class="py-2 px-2 text-center"><input type="number" step="0.5" value="${r.final_marks || 0}" onchange="window.updatePreviewRow(${idx}, 'final_marks', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center w-14" /></td>
          <td class="py-2 px-2 text-center"><input type="number" step="0.5" value="${r.total_obtained || 0}" onchange="window.updatePreviewRow(${idx}, 'total_obtained', this.value)" class="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-center font-bold text-white w-16" /></td>
          <td class="py-2 px-3 text-xs">${hasFlags ? `<span class="preview-validation-badge ${hasImpossible ? 'text-red-400' : 'text-amber-400'} font-semibold">${r.flags.map(escapeHtml).join('; ')}</span>` : '<span class="preview-validation-badge text-emerald-400 font-semibold">Verified</span>'}</td>
          <td class="py-2 px-3 text-center whitespace-nowrap space-x-1">
            <button type="button" onclick="window.editPreviewRecord(${idx})" class="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold">✏️</button>
            <button type="button" onclick="window.deletePreviewRecord(${idx})" class="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold">🗑️</button>
          </td>
        </tr>
      `;
    });
  }

  html += `</tbody></table>`;
  tableContainer.innerHTML = html;
  previewArea.classList.remove('hidden');
}

function setupAdminEventListeners() {
  const loginForm = document.getElementById('admin-login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('admin-login-error');
      if (errBox) errBox.classList.add('hidden');

      const username = document.getElementById('admin-username').value;
      const password = document.getElementById('admin-password').value;

      try {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify({ username, password })
        });
        const data = await res.json();

        if (data.success && data.admin) {
          currentAdmin = data.admin;
          showAdminDashboard();
          if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
        } else {
          if (errBox) {
            const msg = typeof data.error === 'object' ? (data.error.message || JSON.stringify(data.error)) : (data.error || 'Authentication failed.');
            errBox.innerText = msg;
            errBox.classList.remove('hidden');
          }
        }
      } catch (err) {
        if (errBox) {
          errBox.innerText = 'Network error during sign in.';
          errBox.classList.remove('hidden');
        }
      }
    });
  }

  const logoutBtn = document.getElementById('admin-logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await fetch('/api/admin/logout', { method: 'POST', headers: { 'Accept': 'application/json' } });
      window.location.reload();
    });
  }

  const uploadForm = document.getElementById('admin-upload-form');
  if (uploadForm) {
    uploadForm.addEventListener('submit', handleFileUpload);
  }

  // Student Profile Edit Modal Form (Ghalti No. 9 Fix)
  const studentEditForm = document.getElementById('student-edit-form');
  if (studentEditForm) {
    studentEditForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('edit-student-id').value;
      const name = document.getElementById('edit-student-name').value.trim();
      const father_name = document.getElementById('edit-father-name').value.trim();
      const phone = document.getElementById('edit-student-phone').value.trim();
      const father_phone = document.getElementById('edit-father-phone').value.trim();
      const email = document.getElementById('edit-student-email').value.trim();
      const current_semester = parseInt(document.getElementById('edit-current-semester').value) || 1;
      const status = document.getElementById('edit-student-status').value;

      const saveBtn = document.getElementById('edit-save-btn');
      const errBox = document.getElementById('edit-modal-error');
      if (errBox) errBox.classList.add('hidden');
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerText = 'Saving...';
      }

      try {
        const updateRes = await adminFetch(`/api/admin/students/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            father_name,
            phone,
            father_phone,
            email,
            current_semester,
            status
          })
        });
        const updateData = await updateRes.json();
        if (updateData.success) {
          window.closeEditStudentModal();
          if (window.loadStudentManager) window.loadStudentManager();
          if (window.loadAdminDashboardStats) window.loadAdminDashboardStats();
        } else {
          if (errBox) {
            errBox.innerText = updateData.error || 'Failed to update student.';
            errBox.classList.remove('hidden');
          }
        }
      } catch (err) {
        if (errBox) {
          errBox.innerText = `Update error: ${err.message}`;
          errBox.classList.remove('hidden');
        }
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.innerText = 'Save Changes';
        }
      }
    });
  }

  // Explicit event listeners for all Admin tabs (bulletproof backup to inline onclick)
  const tabNames = ['upload', 'students', 'courses', 'overview', 'search', 'atrisk', 'audit', 'cleanup'];
  tabNames.forEach(t => {
    const btn = document.getElementById(`tab-btn-${t}`);
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        window.switchAdminTab(t);
      });
    }
  });
}



function escapeHtml(str) {
  if (str === null || str === undefined) return '';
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
    .replace(/###\s+(.*)/g, '<h4 class="font-bold text-sky-400 text-sm mt-3">$1</h4>')
    .replace(/•\s+(.*)/g, '<li class="ml-4 list-disc">$1</li>')
    .replace(/\n\n/g, '<br/><br/>')
    .replace(/\n/g, '<br/>');
}

// ============================================================================
// ADMIN <-> STUDENT SUPPORT MESSAGE BOX
// ============================================================================

let activeAdminMsgStudentId = null;
let adminMsgThreadsCache = [];
let adminMsgAllStudentsCache = [];
let adminMsgSearchQuery = '';

async function refreshAdminUnreadBadge() {
  try {
    const res = await fetch('/api/admin/messages', { cache: 'no-store' });
    const data = await res.json();
    const badge = document.getElementById('admin-msg-unread-badge');
    if (badge && data && data.success) {
      if (Number(data.totalUnread) > 0) {
        badge.textContent = String(data.totalUnread);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
  } catch (_) {}
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(refreshAdminUnreadBadge, 1500));
} else {
  setTimeout(refreshAdminUnreadBadge, 1500);
}

window.renderAdminMessageStudentList = function () {
  const listEl = document.getElementById('admin-msg-student-list');
  if (!listEl) return;

  const q = String(adminMsgSearchQuery || '').trim().toLowerCase();
  const threadIds = new Set(adminMsgThreadsCache.map(t => t.student_id));

  const matchedThreads = adminMsgThreadsCache.filter(t => {
    if (!q) return true;
    return String(t.student_name || '').toLowerCase().includes(q)
      || String(t.reg_no || '').toLowerCase().includes(q)
      || String(t.batch || '').toLowerCase().includes(q);
  });

  const matchedNewStudents = q
    ? adminMsgAllStudentsCache.filter(s => {
        if (threadIds.has(s.id)) return false;
        const reg = String(s.registration_no || s.reg_no || '');
        return String(s.name || '').toLowerCase().includes(q)
          || reg.toLowerCase().includes(q)
          || String(s.batch || '').toLowerCase().includes(q);
      }).slice(0, 25)
    : [];

  let html = matchedThreads.map(t => {
    const isAct = t.student_id === activeAdminMsgStudentId;
    return `
      <button type="button" onclick="window.loadAdminMessagesTab(${t.student_id})" class="w-full text-left p-3 rounded-xl border transition ${isAct ? 'bg-[#0B4A78]/50 border-[#C89028]' : 'bg-slate-800/40 border-slate-800 hover:border-slate-700'}">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-xs text-white truncate">${escapeHtml(t.student_name)}</span>
          ${t.unread_count > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500 text-white">${t.unread_count}</span>` : ''}
        </div>
        <p class="text-[11px] font-mono text-[#C89028]">Reg: ${escapeHtml(t.reg_no)}${t.batch ? ` • Batch ${escapeHtml(t.batch)}` : ''}</p>
        <p class="text-[11px] text-slate-400 truncate mt-1">${escapeHtml(t.last_message || '')}</p>
      </button>
    `;
  }).join('');

  if (matchedNewStudents.length > 0) {
    html += `<div class="pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Start New Message</div>`;
    html += matchedNewStudents.map(s => {
      const reg = String(s.registration_no || s.reg_no || '');
      const isAct = s.id === activeAdminMsgStudentId;
      return `
        <button type="button" onclick="window.openNewStudentThread(${s.id})" class="w-full text-left p-3 rounded-xl border transition ${isAct ? 'bg-[#0B4A78]/50 border-[#C89028]' : 'bg-slate-800/30 border-slate-800 hover:border-slate-700'}">
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-xs text-white truncate">${escapeHtml(s.name)}</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">New</span>
          </div>
          <p class="text-[11px] font-mono text-[#C89028]">Reg: ${escapeHtml(reg)}${s.batch ? ` • Batch ${escapeHtml(s.batch)}` : ''}</p>
        </button>
      `;
    }).join('');
  }

  if (!html) {
    html = `<p class="text-xs text-slate-400 text-center py-6">No matching student found.</p>`;
  }

  listEl.innerHTML = html;
};

window.onAdminMsgSearchInput = function (val) {
  adminMsgSearchQuery = val || '';
  window.renderAdminMessageStudentList();
};

window.openNewStudentThread = function (studentId) {
  const stu = adminMsgAllStudentsCache.find(s => s.id === studentId);
  if (!stu) return;
  const reg = String(stu.registration_no || stu.reg_no || '');
  if (!adminMsgThreadsCache.some(t => t.student_id === studentId)) {
    adminMsgThreadsCache.unshift({
      student_id: stu.id,
      reg_no: reg,
      student_name: stu.name,
      batch: stu.batch,
      unread_count: 0,
      last_message: 'Start a new conversation...',
      messages: []
    });
  }
  window.loadAdminMessagesTab(studentId);
};

window.loadAdminMessagesTab = async function (selectedStudentId = null) {
  const container = document.getElementById('admin-messages-container');
  if (!container) return;

  if (selectedStudentId !== null) {
    activeAdminMsgStudentId = selectedStudentId;
  }

  try {
    const url = activeAdminMsgStudentId
      ? `/api/admin/messages?studentId=${encodeURIComponent(activeAdminMsgStudentId)}`
      : '/api/admin/messages';
    const [res, stuRes] = await Promise.all([
      fetch(url, { cache: 'no-store' }),
      adminMsgAllStudentsCache.length > 0 ? Promise.resolve(null) : fetch('/api/admin/students', { cache: 'no-store' })
    ]);
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Failed to load messages');

    if (stuRes) {
      try {
        const sData = await stuRes.json();
        if (sData && sData.success && Array.isArray(sData.students)) {
          adminMsgAllStudentsCache = sData.students;
        }
      } catch (_) {}
    }

    const badge = document.getElementById('admin-msg-unread-badge');
    if (badge) {
      if (Number(data.totalUnread) > 0) {
        badge.textContent = String(data.totalUnread);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    const serverThreads = data.threads || [];
    // Preserve any newly-opened empty thread if not yet in serverThreads
    const existingNew = adminMsgThreadsCache.find(
      t => t.student_id === activeAdminMsgStudentId && (!t.messages || t.messages.length === 0) && !serverThreads.some(st => st.student_id === t.student_id)
    );
    adminMsgThreadsCache = existingNew ? [existingNew, ...serverThreads] : serverThreads;

    if (adminMsgThreadsCache.length === 0 && adminMsgAllStudentsCache.length === 0) {
      container.innerHTML = `
        <div class="p-8 rounded-2xl bg-slate-900 border border-slate-800 text-center space-y-2">
          <h3 class="text-sm font-bold text-white">💬 Student Support Messages</h3>
          <p class="text-xs text-slate-400">No student messages have been received yet. When a student submits an inquiry from the Student Portal, it will appear here for your response.</p>
        </div>
      `;
      return;
    }

    if (!activeAdminMsgStudentId || !adminMsgThreadsCache.some(t => t.student_id === activeAdminMsgStudentId)) {
      activeAdminMsgStudentId = adminMsgThreadsCache[0] ? adminMsgThreadsCache[0].student_id : null;
    }
    const activeThread = adminMsgThreadsCache.find(t => t.student_id === activeAdminMsgStudentId) || adminMsgThreadsCache[0] || null;

    container.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <!-- Left: Student Threads List + Search -->
        <div class="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-bold text-white">Students (${adminMsgThreadsCache.length})</h3>
            <button type="button" onclick="window.loadAdminMessagesTab(${activeThread ? activeThread.student_id : 'null'})" class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-semibold border border-slate-700">Refresh</button>
          </div>
          <input
            id="admin-msg-student-search"
            type="text"
            value="${escapeHtml(adminMsgSearchQuery)}"
            oninput="window.onAdminMsgSearchInput(this.value)"
            placeholder="Search by name, reg no, or batch..."
            class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#C89028]"
          />
          <div id="admin-msg-student-list" class="space-y-2 max-h-[380px] overflow-y-auto"></div>
        </div>

        <!-- Right: Active Conversation & Reply Box -->
        <div class="lg:col-span-2 p-5 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col space-y-4">
          ${activeThread ? `
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h3 class="text-sm font-bold text-white">${escapeHtml(activeThread.student_name)}</h3>
              <p class="text-xs text-slate-400 font-mono">Reg No: <strong class="text-[#C89028]">${escapeHtml(activeThread.reg_no)}</strong>${activeThread.batch ? ` • Batch ${escapeHtml(activeThread.batch)}` : ''}</p>
            </div>
          </div>

          <div id="admin-msg-thread" class="h-72 overflow-y-auto p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
            ${(activeThread.messages || []).length === 0
              ? `<div class="p-6 text-center text-xs text-slate-400">No messages in this conversation yet. Send an official message below.</div>`
              : (activeThread.messages || []).map(m => {
                  const isAdmin = m.sender_role === 'admin';
                  const timeStr = m.created_at ? new Date(m.created_at).toLocaleString() : '';
                  return `
                    <div class="flex ${isAdmin ? 'justify-end' : 'justify-start'}">
                      <div class="max-w-[82%] rounded-2xl px-4 py-2.5 text-xs shadow ${isAdmin ? 'bg-[#C89028]/20 text-white border border-[#C89028]/60 rounded-br-sm' : 'bg-slate-800 text-slate-100 border border-slate-700 rounded-bl-sm'}">
                        <div class="flex items-center justify-between gap-3 mb-1">
                          <span class="font-bold text-[10px] uppercase tracking-wider ${isAdmin ? 'text-[#E8C068]' : 'text-sky-300'}">${isAdmin ? 'Admin Reply' : escapeHtml(activeThread.student_name)}</span>
                          ${timeStr ? `<span class="text-[10px] text-slate-400">${escapeHtml(timeStr)}</span>` : ''}
                        </div>
                        <p class="leading-relaxed whitespace-pre-wrap">${escapeHtml(m.message)}</p>
                      </div>
                    </div>
                  `;
                }).join('')}
          </div>

          <form onsubmit="event.preventDefault(); window.sendAdminSupportReply(${activeThread.student_id});" class="space-y-3">
            <textarea id="admin-support-reply-input" rows="2" required placeholder="Write an official reply to the student..." class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#C89028]"></textarea>
            <div class="flex items-center justify-between gap-3">
              <span id="admin-support-reply-status" class="text-xs"></span>
              <button type="submit" id="admin-support-reply-btn" class="px-5 py-2 bg-[#C89028] hover:bg-[#B88010] text-[#003050] font-bold rounded-xl text-xs shadow transition">Send Reply to Student</button>
            </div>
          </form>
          ` : `<div class="p-8 text-center text-xs text-slate-400">Use the search box on the left to select a student and start a conversation.</div>`}
        </div>
      </div>
    `;

    window.renderAdminMessageStudentList();
    const box = document.getElementById('admin-msg-thread');
    if (box) box.scrollTop = box.scrollHeight;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load messages: ${escapeHtml(err.message)}</div>`;
  }
};

window.sendAdminSupportReply = async function (studentId) {
  const input = document.getElementById('admin-support-reply-input');
  const status = document.getElementById('admin-support-reply-status');
  const btn = document.getElementById('admin-support-reply-btn');
  const message = (input && input.value || '').trim();
  if (!message) return;

  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/admin/messages/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ student_id: studentId, message })
    });
    const d = await r.json();
    if (!d.success) throw new Error(d.error || 'Failed to send reply');
    window.loadAdminMessagesTab(studentId);
  } catch (e) {
    if (status) {
      status.textContent = e.message;
      status.className = 'text-xs text-red-400';
    }
  } finally {
    if (btn) btn.disabled = false;
  }
};

// ============================================================================
// ADMIN OFFICIAL ANNOUNCEMENTS BROADCAST BOX
// ============================================================================

window.loadAdminAnnouncementsTab = async function () {
  const container = document.getElementById('admin-announcements-container');
  if (!container) return;

  try {
    const res = await fetch('/api/admin/announcements', { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Failed to load announcements');

    const list = data.announcements || [];
    const maxYr = ((window.GU_LIVE_TIME && window.GU_LIVE_TIME.getYear()) || new Date().getFullYear()) + 1;
    const batchOpts = ['<option value="">All Enrolled Students (All Batches)</option>'];
    for (let y = 2022; y <= Math.max(maxYr, 2027); y++) {
      batchOpts.push(`<option value="${y}">Batch ${y} Students Only</option>`);
    }

    container.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
          <div>
            <h3 class="text-sm font-bold text-white">📢 Broadcast Official Announcement</h3>
            <p class="text-xs text-slate-400 mt-0.5">Publish an announcement to all enrolled students at once, or target a specific batch.</p>
          </div>
          <form onsubmit="event.preventDefault(); window.publishAdminAnnouncement();" class="space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-slate-300 mb-1">Target Audience</label>
                <select id="adm-ann-batch" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#C89028]">
                  ${batchOpts.join('')}
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-300 mb-1">Category</label>
                <select id="adm-ann-cat" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#C89028]">
                  <option value="General">General</option>
                  <option value="Exam">Examination</option>
                  <option value="Holiday">Holiday / Schedule</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-300 mb-1">Announcement Title</label>
              <input id="adm-ann-title" type="text" required placeholder="e.g. Final Examination Schedule Released" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#C89028]" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-300 mb-1">Announcement Details</label>
              <textarea id="adm-ann-msg" rows="4" required placeholder="Write the official announcement message for students..." class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#C89028]"></textarea>
            </div>
            <div class="flex items-center justify-between gap-3">
              <span id="adm-ann-status" class="text-xs"></span>
              <button type="submit" id="adm-ann-submit-btn" class="px-5 py-2 bg-[#C89028] hover:bg-[#B88010] text-[#003050] font-bold rounded-xl text-xs shadow transition">Publish Announcement</button>
            </div>
          </form>
        </div>

        <div class="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-bold text-white">Published Announcements (${list.length})</h3>
            <button type="button" onclick="window.loadAdminAnnouncementsTab()" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-semibold border border-slate-700">Refresh</button>
          </div>
          <div class="space-y-3 max-h-[420px] overflow-y-auto">
            ${list.length === 0 ? '<p class="text-xs text-slate-400">No announcements have been published yet.</p>' : list.map(a => {
              const dateStr = a.created_at ? new Date(a.created_at).toLocaleString() : '';
              return `
                <div class="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700 space-y-1.5 text-xs">
                  <div class="flex items-start justify-between gap-2">
                    <div>
                      <span class="font-bold text-white">${escapeHtml(a.title)}</span>
                      <div class="flex flex-wrap items-center gap-1.5 mt-1">
                        <span class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-semibold">${escapeHtml(a.category || 'General')}</span>
                        <span class="px-2 py-0.5 rounded bg-[#C89028]/20 text-[#E8C068] text-[10px] font-semibold">${a.target_batch ? `Batch ${escapeHtml(a.target_batch)}` : 'All Students'}</span>
                      </div>
                    </div>
                    <button type="button" onclick="window.deleteAdminAnnouncement(${a.id})" class="px-2.5 py-1 rounded bg-red-500/20 hover:bg-red-500/30 text-red-400 text-[11px] font-semibold">Delete</button>
                  </div>
                  <p class="text-slate-300 whitespace-pre-wrap leading-relaxed">${escapeHtml(a.message)}</p>
                  ${dateStr ? `<p class="text-[10px] text-slate-500">${escapeHtml(dateStr)}</p>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-red-400 text-xs">Failed to load announcements: ${escapeHtml(err.message)}</div>`;
  }
};

window.publishAdminAnnouncement = async function () {
  const title = document.getElementById('adm-ann-title')?.value;
  const message = document.getElementById('adm-ann-msg')?.value;
  const category = document.getElementById('adm-ann-cat')?.value;
  const target_batch = document.getElementById('adm-ann-batch')?.value;
  const status = document.getElementById('adm-ann-status');
  const btn = document.getElementById('adm-ann-submit-btn');

  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/admin/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, message, category, target_batch })
    });
    const d = await r.json();
    if (!d.success) throw new Error(d.error || 'Failed to publish');
    window.loadAdminAnnouncementsTab();
  } catch (e) {
    if (status) {
      status.textContent = e.message;
      status.className = 'text-xs text-red-400';
    }
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.deleteAdminAnnouncement = async function (id) {
  await fetch(`/api/admin/announcements/${id}`, { method: 'DELETE' });
  window.loadAdminAnnouncementsTab();
};
