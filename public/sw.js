/**
 * Ghani University Hub Portal - Service Worker for Background Desktop/Mobile Push Notifications
 * Delivers notifications directly to the student's computer/phone even when the portal tab is closed.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Ghani University Hub Portal',
    body: 'New academic update available.',
    url: '/'
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && parsed.title) payload = { ...payload, ...parsed };
    }
  } catch (_) {
    try {
      payload.body = event.data.text();
    } catch (_) {}
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/images/logo.png?v=20261218_hub',
      badge: '/favicon.png?v=20261218_hub',
      tag: 'gu-portal-' + (payload.type || 'general') + '-' + Date.now(),
      requireInteraction: false,
      data: { url: payload.url || '/' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
