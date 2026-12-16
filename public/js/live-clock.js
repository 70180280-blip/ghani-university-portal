/**
 * Ghani University Portal - Live Google-Synced Clock & Auto Year/Session Updater
 * Automatically updates all [data-live-clock], [data-live-year],
 * [data-live-session], and [data-live-term] elements in real time (Asia/Karachi).
 */
(function () {
  const TIMEZONE = 'Asia/Karachi';
  let serverOffsetMs = 0;

  function computeParts(dateObj) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric'
    }).formatToParts(dateObj);

    const map = {};
    for (const p of parts) map[p.type] = p.value;

    const year = parseInt(map.year, 10) || dateObj.getFullYear();
    const month = parseInt(map.month, 10) || (dateObj.getMonth() + 1);

    const academicSession = month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
    const currentTerm =
      month >= 8 ? `Fall ${year}` : month >= 6 ? `Summer ${year}` : `Spring ${year}`;

    const formattedDate = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      weekday: 'short',
      month: 'short',
      day: '2-digit',
      year: 'numeric'
    }).format(dateObj);

    const formattedTime = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }).format(dateObj);

    return {
      year,
      month,
      academicSession,
      currentTerm,
      formattedDate,
      formattedTime,
      clockText: `${formattedDate} • ${formattedTime} PKT`
    };
  }

  function renderLiveElements() {
    const now = new Date(Date.now() + serverOffsetMs);
    const info = computeParts(now);

    document.querySelectorAll('[data-live-clock]').forEach((el) => {
      el.textContent = info.clockText;
    });
    document.querySelectorAll('[data-live-year]').forEach((el) => {
      el.textContent = String(info.year);
    });
    document.querySelectorAll('[data-live-session]').forEach((el) => {
      el.textContent = info.academicSession;
    });
    document.querySelectorAll('[data-live-term]').forEach((el) => {
      el.textContent = info.currentTerm;
    });
  }

  async function syncWithServer() {
    try {
      const t0 = Date.now();
      const res = await fetch('/api/system/time', { cache: 'no-store' });
      const data = await res.json();
      const t1 = Date.now();
      if (data && data.success && typeof data.epochMs === 'number') {
        const midpoint = Math.round((t0 + t1) / 2);
        serverOffsetMs = data.epochMs - midpoint;
        renderLiveElements();
      }
    } catch (_) {
      // Fallback gracefully to browser clock if network temporarily unavailable
    }
  }

  window.GU_LIVE_TIME = {
    getNow: () => new Date(Date.now() + serverOffsetMs),
    getYear: () => computeParts(new Date(Date.now() + serverOffsetMs)).year,
    getAcademicSession: () => computeParts(new Date(Date.now() + serverOffsetMs)).academicSession,
    getCurrentTerm: () => computeParts(new Date(Date.now() + serverOffsetMs)).currentTerm,
    sync: syncWithServer,
    render: renderLiveElements
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      renderLiveElements();
      syncWithServer();
    });
  } else {
    renderLiveElements();
    syncWithServer();
  }

  setInterval(renderLiveElements, 1000);
  setInterval(syncWithServer, 15 * 60 * 1000);
})();
