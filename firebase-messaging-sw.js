/* Reparto · service worker de avisos (Firebase Cloud Messaging).
   Recibe los avisos ("pedido nuevo", "perdimos tu señal") con la app cerrada o en segundo plano y lo muestra con vibración. */
self.window = self; // config.js escribe en window.*
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js', 'config.js');
firebase.initializeApp(self.FIREBASE_CONFIG);
const messaging = firebase.messaging();

// El servidor manda solo "data" (sin "notification"), así la notificación la armamos acá y controlamos vibración y reemplazo.
// Un solo aviso por tipo en pantalla, pero SIN reemplazar en el lugar: en iPhone (Safari) una notificación con el mismo "tag"
// reemplaza a la anterior en silencio (renotify no existe ahí), por eso "me llega pero no suena". Entonces cerramos la vieja
// del mismo tipo y mostramos la nueva con un tag único: para el sistema es una notificación nueva y suena.
messaging.onBackgroundMessage(payload => {
  const d = payload.data || {};
  const tipo = d.tag || 'sin-senal';
  const mostrar = () => self.registration.showNotification(d.title || 'Shivo\'s Reparto', {
    body: d.body || '',
    tag: tipo + '-' + Date.now(),
    requireInteraction: true,    // queda hasta que lo toque
    vibrate: [400, 150, 400, 150, 400, 150, 400],
    silent: false,               // con sonido del celu
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { url: d.url || 'repartidor.html', tipo }
  });
  return self.registration.getNotifications().then(list => {
    list.forEach(n => { if (n.data && n.data.tipo === tipo) n.close(); });
  }).catch(() => {}).then(mostrar);
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || 'repartidor.html', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if (c.url.startsWith(self.registration.scope) && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
