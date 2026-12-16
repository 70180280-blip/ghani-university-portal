/**
 * Live Academic Time & Google NTP Sync Utility
 * Automatically keeps years, academic sessions, terms, dates, and Pakistan Standard Time (Asia/Karachi)
 * synchronized with Google's HTTP Date header (with seamless server-clock fallback).
 */

const https = require('https');

const TIMEZONE = 'Asia/Karachi';
const SYNC_TTL_MS = 5 * 60 * 1000; // Re-sync with Google every 5 minutes

let cachedOffsetMs = 0;
let lastSyncAt = 0;
let lastSource = 'server-clock';
let pendingSync = null;

function fetchGoogleDateMs(timeoutMs = 1800) {
  return new Promise((resolve) => {
    const req = https.request(
      'https://www.google.com/generate_204',
      { method: 'HEAD', timeout: timeoutMs },
      (res) => {
        const dateHeader = res.headers && res.headers.date;
        res.resume();
        if (dateHeader) {
          const parsed = Date.parse(dateHeader);
          if (!Number.isNaN(parsed)) {
            return resolve(parsed);
          }
        }
        resolve(null);
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

async function syncWithGoogleIfNeeded(force = false) {
  const now = Date.now();
  if (!force && lastSyncAt > 0 && now - lastSyncAt < SYNC_TTL_MS) {
    return { offsetMs: cachedOffsetMs, source: lastSource };
  }
  if (pendingSync) return pendingSync;

  pendingSync = (async () => {
    const before = Date.now();
    const googleMs = await fetchGoogleDateMs(1800);
    const after = Date.now();
    if (googleMs !== null) {
      const midpoint = Math.round((before + after) / 2);
      cachedOffsetMs = googleMs - midpoint;
      lastSource = 'google-ntp';
    } else if (lastSyncAt === 0) {
      cachedOffsetMs = 0;
      lastSource = 'server-clock';
    }
    lastSyncAt = Date.now();
    pendingSync = null;
    return { offsetMs: cachedOffsetMs, source: lastSource };
  })();

  return pendingSync;
}

function getPakistanParts(dateObj = new Date(Date.now() + cachedOffsetMs)) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  const parts = fmt.formatToParts(dateObj);
  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10); // 1..12
  const day = parseInt(map.day, 10);

  // Academic Session: Aug-Dec => YYYY-(YYYY+1), Jan-Jul => (YYYY-1)-YYYY
  const academicSession = month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
  const currentTerm =
    month >= 8 ? `Fall ${year}` : month >= 6 ? `Summer ${year}` : `Spring ${year}`;

  const dateFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    weekday: 'short',
    month: 'short',
    day: '2-digit',
    year: 'numeric'
  }).format(dateObj);

  const timeFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(dateObj);

  return {
    iso: dateObj.toISOString(),
    epochMs: dateObj.getTime(),
    year,
    month,
    day,
    weekday: map.weekday,
    academicSession,
    currentTerm,
    formattedDate: dateFmt,
    formattedTime: timeFmt,
    timezone: TIMEZONE
  };
}

async function getLiveTimePayload() {
  const sync = await syncWithGoogleIfNeeded(false);
  const nowDate = new Date(Date.now() + sync.offsetMs);
  return {
    success: true,
    source: sync.source,
    ...getPakistanParts(nowDate)
  };
}

function getCurrentYear() {
  return getPakistanParts().year;
}

function getCurrentAcademicSession() {
  return getPakistanParts().academicSession;
}

module.exports = {
  getLiveTimePayload,
  getPakistanParts,
  getCurrentYear,
  getCurrentAcademicSession,
  syncWithGoogleIfNeeded
};
