// Privacy-preserving Web Push handler for Hams PWA
self.addEventListener('push', (event) => {
  let data = {
    title: 'همس — إشعار جديد',
    body: 'لديك رسالة مشفّرة جديدة',
    url: '/',
    type: 'message'
  };
  try {
    if (event.data) {
      data = { ...data, ...event.data.json() };
    }
  } catch {
    // Fallback to default generic encrypted notification
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: data.type === 'call' ? `call-${data.roomId}` : `msg-${data.roomId}`,
      renotify: true,
      requireInteraction: data.type === 'call',
      vibrate: data.type === 'call' ? [300, 150, 300, 150, 300] : [120, 60, 120],
      data: { url: data.url || '/' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          client.navigate?.(targetUrl);
          return;
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
