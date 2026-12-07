/* Reparto · avisos "perdimos tu señal" al repartidor.
   - vigilarSenal: corre solo cada minuto. Si un repartidor tiene pedidos en camino y hace más de 2 min que no manda ubicación,
     le llega una notificación al celu (vibración + sonido). Se repite cada 3 min, hasta MAX_AVISOS veces, y se corta cuando vuelve la señal.
   - despertar: lo llama el botón "Despertar" del panel para avisarle a mano (solo el equipo del local). */
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

initializeApp();
const db = getFirestore();

const REGION = 'southamerica-east1';
const LOCAL = 'shivos';
const SIN_SENAL_MS = 2 * 60 * 1000;   // sin ubicación hace más de esto = se le avisa
const ENTRE_AVISOS_MS = 3 * 60 * 1000; // cada cuánto se repite el aviso
const MAX_AVISOS = 3;                  // cuántas veces se insiste por cada corte de señal
const SALIO_MIN_MS = 60 * 1000;        // no se avisa durante el primer minuto del viaje
const LISTO_MAX = 4;                   // cuántas veces se avisa de un pedido listo que nadie salió a llevar
const LISTO_VIEJO_MS = 30 * 60 * 1000; // pedidos listos hace más que esto ya no se avisan (quedaron colgados)
const keyOf = e => String(e || '').trim().toLowerCase().replace(/\./g, ',');
const col = n => db.collection('reparto').doc(LOCAL).collection(n);

async function mandar(k, titulo, cuerpo, tag) {
  const tdoc = await col('tokens').doc(k).get();
  const token = tdoc.exists && tdoc.data().token;
  if (!token) return 'sin-token';
  try {
    await getMessaging().send({
      token,
      data: { title: titulo, body: cuerpo, url: 'repartidor.html', tag: tag || 'sin-senal' },
      webpush: { headers: { Urgency: 'high', TTL: '120' } },
      android: { priority: 'high' }
    });
    return 'ok';
  } catch (e) {
    if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(e.code || '')) await col('tokens').doc(k).delete().catch(() => { });
    console.error('push', k, e.code || e.message);
    return 'error';
  }
}

const textoPedidos = ps => ps.length === 1 ? (ps[0].nombre || 'cliente') + (ps[0].dir ? ' (' + ps[0].dir + ')' : '') : ps.length + ' pedidos';

/* vigilarSenal también avisa de pedidos nuevos (cada 1 min). */
exports.vigilarSenal = onSchedule({ schedule: 'every 1 minutes', region: REGION, timeZone: 'America/Argentina/Buenos_Aires', timeoutSeconds: 60 }, async () => {
  const now = Date.now();
  const snap = await col('pedidos').where('estado', '==', 'camino').get();
  const porRider = {};
  snap.forEach(d => {
    const o = d.data();
    if (!o.repartidorEmail || !o.salio || o.llegoT || now - o.salio < SALIO_MIN_MS) return;
    const k = keyOf(o.repartidorEmail);
    (porRider[k] = porRider[k] || { nombre: o.repartidor || '', pedidos: [] }).pedidos.push(o);
  });

  // Pedido nuevo asignado por el local: push al celu (si tiene la app abierta ya le suena el beep de adentro).
  const NUEVO_MAX_MS = 10 * 60 * 1000; // no se avisa de pedidos viejos (por ej. la primera vez que se activa esto)
  for (const d of snap.docs) {
    const o = d.data();
    if (!o.avisarNuevo || o.pushNuevo || !o.repartidorEmail || !o.salio || o.llegoT || now - o.salio > NUEVO_MAX_MS) continue;
    const res = await mandar(keyOf(o.repartidorEmail), 'Pedido nuevo', textoPedidos([o]) + '. Abrí la app y dejá la pantalla prendida.', 'pedido-nuevo');
    await d.ref.update({ pushNuevo: now, pushNuevoRes: res }).catch(() => { });
  }

  // Pedidos Listos que nadie salió a llevar (la caja los pasó a Listo/Enviado en Fudo y el repartidor no tocó «Salir»):
  // push a los repartidores al pasar a Listo y recordatorio cada 3 min, hasta LISTO_MAX veces. Los recordatorios no van a quien ya está en la calle.
  try {
  const lsnap = await col('pedidos').where('estado', '==', 'listo').get();
  if (!lsnap.empty) {
    const loc = await db.collection('reparto').doc(LOCAL).get();
    const riders = Object.keys((loc.exists && loc.data().riders) || {});
    for (const d of lsnap.docs) {
      const o = d.data(), desde = o.listoT || o.creado || now, n = o.pushListoN || 0;
      if (now - desde > LISTO_VIEJO_MS || n >= LISTO_MAX || (n > 0 && now - (o.pushListo || 0) < ENTRE_AVISOS_MS - 20000)) continue;
      const dest = n === 0 ? riders : riders.filter(k => !porRider[k]);
      const res = await Promise.all(dest.map(k => mandar(k, n ? 'Pedido esperando' : 'Pedido listo para salir', (n ? 'Sigue sin salir: ' : '') + textoPedidos([o]) + '. Abrí la app y tocá «Salir».', 'pedido-listo')));
      await d.ref.update({ pushListo: now, pushListoN: n + 1, pushListoOk: res.filter(x => x === 'ok').length }).catch(() => { });
    }
  }
  } catch (e) { console.error('listos', e.message); } // que un fallo acá no frene los avisos de señal

  // Alertas de repartidores que ya no tienen pedidos en camino: se limpian.
  const alertas = await col('alertas').get();
  await Promise.all(alertas.docs.filter(d => !porRider[d.id]).map(d => d.ref.delete()));

  for (const [k, r] of Object.entries(porRider)) {
    const [pz, al] = await Promise.all([col('pos').doc(k).get(), col('alertas').doc(k).get()]);
    const p = pz.exists ? pz.data() : null;
    const sinSenal = !p || !p.activo || now - (p.t || 0) > SIN_SENAL_MS;
    if (!sinSenal) { if (al.exists) await al.ref.delete(); continue; } // volvió la señal
    const a = al.exists ? al.data() : null;
    if (a && (a.n >= MAX_AVISOS || now - a.t < ENTRE_AVISOS_MS - 20000)) continue;
    const res = await mandar(k, 'Perdimos tu señal', 'Abrí la app para que el cliente te siga. En camino: ' + textoPedidos(r.pedidos));
    await col('alertas').doc(k).set({ name: r.nombre, n: (a ? a.n : 0) + 1, t: now, desde: a ? a.desde : now, resultado: res, manual: false });
  }
});

exports.despertar = onCall({ region: REGION }, async req => {
  const email = req.auth && req.auth.token.email_verified && String(req.auth.token.email || '').toLowerCase();
  if (!email) throw new HttpsError('unauthenticated', 'Entrá con tu cuenta.');
  const loc = await db.collection('reparto').doc(LOCAL).get();
  if (!loc.exists || !(loc.data().staff || []).includes(email)) throw new HttpsError('permission-denied', 'Solo el equipo del local.');
  if (req.data && req.data.todos) { // aviso a mano a todos los repartidores (pedido listo que no sale)
    const ks = Object.keys(loc.data().riders || {});
    const rs = await Promise.all(ks.map(r => mandar(r, 'Pedido listo para salir', String(req.data.texto || 'Hay pedidos esperando').slice(0, 140) + '. Abrí la app y tocá «Salir».', 'pedido-listo')));
    return { ok: rs.includes('ok'), motivo: rs.includes('ok') ? 'ok' : (rs[0] || 'sin-token'), n: rs.filter(x => x === 'ok').length };
  }
  const k = keyOf(req.data && req.data.email);
  if (!k || !(k in (loc.data().riders || {}))) throw new HttpsError('invalid-argument', 'Repartidor desconocido.');
  const res = await mandar(k, 'Te están buscando', 'Abrí la app de Reparto: el local no te ve en el mapa.');
  const prev = await col('alertas').doc(k).get();
  await col('alertas').doc(k).set({ name: loc.data().riders[k], n: prev.exists ? prev.data().n : 0, t: Date.now(), desde: prev.exists ? prev.data().desde : Date.now(), resultado: res, manual: true });
  return { ok: res === 'ok', motivo: res };
});
