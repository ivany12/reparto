/* Reparto · avisos push para el repartidor (Firebase Cloud Messaging). Módulo ES, solo lo usa repartidor.html. */
import { app, ref, setDoc, keyOf } from './fb.js';

const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalada = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/* Estado para mostrar en pantalla: 'off' (no aplica), 'iphone' (instalar en inicio), 'pedir' (falta aceptar), 'bloqueado', 'ok'. */
export function estadoAvisos() {
  if (!window.FCM_VAPID_KEY) return 'off';
  if (iOS && !instalada()) return 'iphone';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'off';
  if (Notification.permission === 'denied') return 'bloqueado';
  return Notification.permission === 'granted' ? 'ok' : 'pedir';
}

/* Registra este celu para recibir avisos. pedir=true muestra el cartel de permiso (hay que llamarlo desde un toque). */
export async function activarAvisos(email, nombre, pedir) {
  const st = estadoAvisos();
  if (st === 'off' || st === 'iphone' || st === 'bloqueado') return st;
  if (Notification.permission !== 'granted') {
    if (!pedir) return 'pedir';
    if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'bloqueado' : 'pedir';
  }
  const { getMessaging, getToken } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js');
  const reg = await navigator.serviceWorker.register('firebase-messaging-sw.js');
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: window.FCM_VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) return 'pedir';
  await setDoc(ref('tokens', keyOf(email)), { name: nombre, token, upd: Date.now() });
  return 'ok';
}
