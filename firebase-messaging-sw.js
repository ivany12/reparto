/* Reparto · service worker de avisos (Firebase Cloud Messaging).
   Recibe los avisos ("pedido nuevo", "perdimos tu señal") con la app cerrada o en segundo plano y lo muestra con vibración. */
self.window = self; // config.js escribe en window.*
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js', 'config.js');
firebase.initializeApp(self.FIREBASE_CONFIG);
const messaging = firebase.messaging();

// El servidor manda solo "data" (sin "notification"), así la notificación la armamos acá y controlamos vibración y reemplazo.
messaging.onBackgroundMessage(payload => {
  const d = payload.data || {};
  return self.registration.showNotification(d.title || 'Shivo\'s Reparto', {
    body: d.body || '',
    tag: d.tag || 'sin-senal',   // un solo aviso por tipo en pantalla: el nuevo reemplaza al anterior
    renotify: true,              // y vuelve a vibrar
    requireInteraction: true,    // queda hasta que lo toque
    vibrate: [400, 150, 400, 150, 400, 150, 400],
    silent: false,               // con sonido del celu
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { url: d.url || 'repartidor.html' }
  });
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || 'repartidor.html', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if (c.url.startsWith(self.registration.scope) && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
