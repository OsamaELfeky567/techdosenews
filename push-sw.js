// TD-Arabi web push service worker (self-hosted, no third party).
// The worker sends a payload-less push; this file wakes, asks the API for the latest article and shows it.
// Registered by every page on load (see the header script in build-site.mjs).
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const API = 'https://td-bot.td-arabi.workers.dev';

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data = { title: 'TD بالعربي', url: 'https://td-arabi.com/' };
    try {
      const r = await fetch(API + '/push/latest?t=' + Date.now());
      if (r.ok) { const j = await r.json(); if (j && j.title) data = j; }
    } catch (e) {}
    await self.registration.showNotification(data.title, {
      body: 'خبر تقني جديد على TD بالعربي',
      icon: 'https://td-arabi.com/icon-192.png',
      badge: 'https://td-arabi.com/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: 'td-article',
      data: { url: data.url || 'https://td-arabi.com/' },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || 'https://td-arabi.com/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if (c.url === url && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  })());
});
