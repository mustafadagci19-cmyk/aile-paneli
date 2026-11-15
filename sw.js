/**
 * Aile Paneli — Service Worker
 * Görev 1: gelen push mesajını telefonda bildirim olarak göstermek.
 * Görev 2: bildirime dokununca uygulamayı doğru sayfada açmak.
 *
 * Not: iOS her push için bildirim göstermeyi zorunlu tutar (userVisibleOnly).
 * Bu yüzden push geldiğinde HER ZAMAN showNotification çağrılıyor.
 */

const VARSAYILAN_IKON = '/assets/ikon-192.png';
const VARSAYILAN_ROZET = '/assets/favicon-64.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (olay) => {
  olay.waitUntil(self.clients.claim());
});

self.addEventListener('push', (olay) => {
  let veri = {
    baslik: 'Aile Paneli',
    govde: 'Yeni bir bildirim var.',
    url: '/#ana',
    etiket: 'aile-paneli',
  };

  if (olay.data) {
    try {
      veri = { ...veri, ...olay.data.json() };
    } catch (hata) {
      try {
        veri.govde = olay.data.text() || veri.govde;
      } catch (_) {
        /* yoksay */
      }
    }
  }

  olay.waitUntil(
    self.registration.showNotification(veri.baslik || 'Aile Paneli', {
      body: veri.govde || '',
      icon: veri.icon || VARSAYILAN_IKON,
      badge: veri.badge || VARSAYILAN_ROZET,
      tag: veri.etiket || veri.tag || 'aile-paneli',
      renotify: false,
      requireInteraction: false,
      lang: 'tr',
      data: { url: veri.url || '/#ana' },
    })
  );
});

self.addEventListener('notificationclick', (olay) => {
  olay.notification.close();
  const veri = olay.notification.data || {};
  const hedef = veri.url || '/#ana';

  olay.waitUntil(
    (async () => {
      const istemciler = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const istemci of istemciler) {
        if (new URL(istemci.url).origin !== self.location.origin) continue;
        if (istemci.postMessage) istemci.postMessage({ tip: 'git', yol: hedef });
        if (istemci.focus) {
          try {
            await istemci.focus();
          } catch (_) {
            /* yoksay */
          }
        }
        return;
      }
      if (self.clients.openWindow) {
        try {
          await self.clients.openWindow(hedef);
        } catch (_) {
          /* yoksay */
        }
      }
    })()
  );
});
