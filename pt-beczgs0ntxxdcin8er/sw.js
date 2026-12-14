// Private test service worker: scoped to this page only, so the public push-sw.js is untouched.
// It reports a one-time receipt when a push arrives and when the notification is clicked.
const API = 'https://td-bot.td-arabi.workers.dev';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
async function receipt(kind, sub) {
  try {
    await fetch(API + '/push/receipt', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint, kind, at: new Date().toISOString() }),
    });
  } catch (e) {}
}
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    const sub = await self.registration.pushManager.getSubscription();
    if (sub) await receipt('push', sub);
    let data = { title: 'اختبار إشعارات TD بالعربي', url: 'https://td-arabi.com/' };
    try { const r = await fetch(API + '/push/latest?t=' + Date.now()); if (r.ok) { const j = await r.json(); if (j && j.title) data = j; } } catch (e) {}
    await self.registration.showNotification(data.title, {
      body: 'اختبار: لو وصلتك الرسالة دي يبقى الإشعارات شغالة',
      icon: 'https://td-arabi.com/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: 'td-test',
      data: { url: data.url || 'https://td-arabi.com/' },
    });
  })());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || 'https://td-arabi.com/';
  event.waitUntil((async () => {
    const sub = await self.registration.pushManager.getSubscription();
    if (sub) await receipt('click', sub);
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if (c.url === url && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  })());
});
