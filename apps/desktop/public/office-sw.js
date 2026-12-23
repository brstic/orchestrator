/**
 * The office's notifications on a phone (docs/PUSH.md): shows what the office sent, and opens it on a tap. Nothing
 * else: no page or answer of the office is kept here, and no request passes through it.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let n = {};
  try {
    n = event.data.json();
  } catch {
    /* shown all the same: a push that shows nothing costs the page its permission */
  }
  event.waitUntil(
    self.registration.showNotification(String(n.title || 'The office'), {
      body: String(n.body || ''),
      tag: n.tag ? String(n.tag) : undefined,
      icon: '/office/icon-192.png',
      data: { open: String(n.open || '') },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const open = (event.notification.data && event.notification.data.open) || '';
  event.waitUntil(
    (async () => {
      // Left for the page as well: an app the phone had put to sleep does not always hear what it is told.
      if (open) await caches.open('office-open').then((c) => c.put('/office-open', new Response(JSON.stringify({ open, at: Date.now() })))).catch(() => undefined);
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const office = windows.find((w) => /^\/(chat\/?|index\.html)?$/.test(new URL(w.url).pathname));
      if (office) {
        await office.focus().catch(() => undefined);
        office.postMessage({ type: 'office-open', open });
        return;
      }
      await self.clients.openWindow(open ? `/?open=${encodeURIComponent(open)}` : '/');
    })(),
  );
});
