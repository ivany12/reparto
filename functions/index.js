/* Reparto · avisos "perdimos tu señal" al repartidor.
   - vigilarSenal: corre solo cada minuto. Si un repartidor tiene pedidos en camino y hace más de 2 min que no manda ubicación,
     le llega una notificación al celu (vibración + sonido). Se repite cada 3 min, hasta MAX_AVISOS veces, y se corta cuando vuelve la señal.
   - despertar: lo llama el botón "Despertar" del panel para avisarle a mano (solo el equipo del local). */
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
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
  const porRider = {}, enCalle = new Set(); // enCalle: todo el que tiene un pedido En camino (aunque recién salga)
  snap.forEach(d => {
    const o = d.data();
    if (o.repartidorEmail) enCalle.add(keyOf(o.repartidorEmail));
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
  // push a los repartidores al pasar a Listo y recordatorio cada 3 min, hasta LISTO_MAX veces. Ni el aviso ni los recordatorios van a quien ya está en la calle.
  try {
  const lsnap = await col('pedidos').where('estado', '==', 'listo').get();
  if (!lsnap.empty) {
    const loc = await db.collection('reparto').doc(LOCAL).get();
    const riders = Object.keys((loc.exists && loc.data().riders) || {});
    for (const d of lsnap.docs) {
      const o = d.data(), desde = o.listoT || o.creado || now, n = o.pushListoN || 0;
      if (now - desde > LISTO_VIEJO_MS || n >= LISTO_MAX || (n > 0 && now - (o.pushListo || 0) < ENTRE_AVISOS_MS - 20000)) continue;
      const dest = riders.filter(k => !enCalle.has(k)); // nunca suena a quien está repartiendo
      if (!dest.length) continue; // todos en la calle: no se gasta el aviso, sale cuando alguno quede libre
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
    const lt = await col('latido').doc(k).get();
    const res = await mandar(k, 'Perdimos tu señal', (lt.exists ? 'Abrí Traccar y fijate que diga «Started». ' : 'Abrí la app para que el cliente te siga. ') + 'En camino: ' + textoPedidos(r.pedidos));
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

/* ───────── Ubicación en segundo plano (iPhone) ─────────
   Safari/PWA no puede mandar ubicación con la pantalla bloqueada ni con Google Maps adelante. La app gratuita «Traccar Client»
   sí, y le manda la posición a esta función. Acá se hace lo mismo que hace repartidor.html al publicar: se actualiza la posición del repartidor
   y el seguimiento (moto, cuántos faltan, minutos) de cada pedido que lleva en camino.
   Identificación: el «ID del dispositivo» de Traccar es  <nombre del repartidor>-<clave>  (la clave es la misma de «Fudo en la caja»; el panel lo muestra en Ajustes).
   Privacidad: si el repartidor no tiene pedidos en camino (ni está volviendo al local) la posición se descarta; solo se guarda la hora (latido/{k}),
   para saber que Traccar está prendido antes de salir. */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const distM = (a, b) => {
  const R = 6371000, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
function etaMin(from, stops) { // igual que GEO.etaMin del panel: línea recta x 1,35 a ~17 km/h + 2 min por parada intermedia
  if (!from || !stops || !stops.length) return null;
  const V = 17000 / 60; let prev = from, mins = 0;
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    if (!s || !isFinite(s.lat) || !isFinite(s.lng)) return null;
    mins += distM(prev, s) * 1.35 / V + (i > 0 ? 2 : 0); prev = s;
  }
  return Math.max(1, Math.round(mins));
}
const cacheGps = { t: 0, clave: '', riders: {} };
const VIEJA_MS = 10 * 60 * 1000; // posiciones más viejas que esto se descartan (iOS puede demorar el envío unos minutos: antes se tiraba todo lo de más de 2 min)
exports.ubicacion = onRequest({ region: REGION, maxInstances: 5, timeoutSeconds: 30 }, async (req, res) => {
  const now = Date.now(), entry = { r: now };
  let rider = null;
  // Cierra la respuesta y deja en latido/{k}.log una línea por cada aviso recibido (hora, antigüedad del dato, resultado): así se ve qué pasa con Traccar.
  const cerrar = async (txt, code) => {
    entry.res = txt;
    if (rider) {
      try {
        const ref = col('latido').doc(rider.k), cur = await ref.get();
        const log = ((cur.exists && Array.isArray(cur.data().log)) ? cur.data().log : []).slice(-299);
        const ult = log[log.length - 1];
        // Traccar manda ~1 ubicación por segundo: se anota una cada 10 s (los errores y cambios de resultado siempre) para que el registro cubra el viaje entero
        if (!(ult && ult.res === entry.res && entry.res === 'ok' && entry.r - ult.r < 10000)) log.push(entry);
        const tl = entry.la !== undefined ? now : ((cur.exists && cur.data().tl) || null); // tl = última vez que llegó una UBICACIÓN de verdad (t incluye los latidos sin ubicación)
        await ref.set({ name: rider.name, t: now, tl, ua: String(req.get('user-agent') || '').slice(0, 60), log });
      } catch (e) { console.error('latido', e.message); }
    }
    return res.status(code || 200).send(txt);
  };
  try {
    const q = req.query || {};
    // El cuerpo puede venir como JSON, como form o como texto suelto según la versión de Traccar Client.
    let b = req.body;
    if (Buffer.isBuffer(b)) b = b.toString('utf8');
    if (typeof b === 'string') { const t = b.trim(); try { b = JSON.parse(t); } catch { b = Object.fromEntries(new URLSearchParams(t)); } }
    if (!b || typeof b !== 'object') b = {};
    let lc = b.location ?? q.location ?? {};
    if (Array.isArray(lc)) lc = lc[lc.length - 1] || {}; // varias posiciones juntas: la última
    if (typeof lc === 'string') { const [la, lo] = lc.split(','); lc = { coords: { latitude: la, longitude: lo } }; } // formato «lat,lon»
    const co = lc.coords || lc;
    const fallo = (code, msg) => { console.warn('ubicacion', code, msg, 'ua=' + (req.get('user-agent') || ''), 'query=' + JSON.stringify(q).replace(/-[A-Za-z0-9]{6,}/g, '-***').slice(0, 300), 'body=' + JSON.stringify(b).replace(/-[A-Za-z0-9]{6,}/g, '-***').slice(0, 600)); return cerrar(msg, code); };
    const id = String(q.id || q.deviceid || q.device_id || b.id || b.deviceid || b.device_id || b.deviceId || '').trim();
    const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };
    const lat = num(q.lat ?? b.lat ?? co.latitude ?? co.lat), lng = num(q.lon ?? q.lng ?? b.lon ?? b.lng ?? co.longitude ?? co.lon ?? co.lng);
    let hdg = num(q.bearing ?? q.heading ?? b.bearing ?? b.heading ?? co.heading ?? q.cog ?? b.cog);
    if (hdg !== null && (hdg < 0 || hdg > 360)) hdg = null;
    // quién es: <nombre>-<clave>  (se identifica primero, para que hasta un dato viejo o descartado quede anotado como «Traccar está vivo»)
    if (now - cacheGps.t > 60000) {
      const [sec, loc] = await Promise.all([col('secretos').doc('ingest').get(), db.collection('reparto').doc(LOCAL).get()]);
      cacheGps.clave = sec.exists ? String(sec.data().valor || '') : ''; cacheGps.riders = (loc.exists && loc.data().riders) || {}; cacheGps.t = now;
    }
    const cut = id.lastIndexOf('-');
    const nombre = cut > 0 ? norm(id.slice(0, cut)) : '', clave = cut > 0 ? id.slice(cut + 1) : '';
    const hit = Object.entries(cacheGps.riders).find(([, n]) => norm(n) === nombre);
    if (!cacheGps.clave || clave !== cacheGps.clave || !hit) return fallo(403, 'ID no válido' + (hit ? ' (clave)' : ' (nombre «' + nombre + '»)'));
    const [k, name] = hit, email = k.replace(/,/g, '.');
    rider = { k, name };
    const sp = num(q.speed ?? b.speed ?? co.speed), bt = num(q.batt ?? b.batt ?? (b.battery && b.battery.level));
    if (sp !== null) entry.sp = Math.round(sp * 10) / 10;
    if (bt !== null) entry.bt = Math.round(bt <= 1 ? bt * 100 : bt);
    if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) { // Traccar manda «latidos» (solo batería y una hora) cuando el GPS está en pausa: se anota, pero no es una ubicación
      let t0 = q.timestamp ?? b.timestamp; t0 = t0 === undefined || t0 === '' ? null : isNaN(+t0) ? Date.parse(t0) : (+t0 < 1e12 ? +t0 * 1000 : +t0);
      if (t0 && isFinite(t0)) entry.ed = Math.round((now - t0) / 1000);
      return cerrar('latido sin ubicación');
    }
    entry.la = Math.round(lat * 1e5) / 1e5; entry.lo = Math.round(lng * 1e5) / 1e5;
    let ts = q.timestamp ?? b.timestamp ?? lc.timestamp;
    ts = ts === undefined || ts === '' ? now : isNaN(+ts) ? Date.parse(ts) : (+ts < 1e12 ? +ts * 1000 : +ts);
    if (!isFinite(ts)) ts = now;
    entry.ed = Math.round((now - ts) / 1000); // edad del dato en segundos (si es grande, el celu lo mandó con demora)
    if (now - ts > VIEJA_MS) return cerrar('vieja');
    const tpos = Math.min(now, ts);
    const [snap, pz] = await Promise.all([col('pedidos').where('estado', '==', 'camino').where('repartidorEmail', '==', email).get(), col('pos').doc(k).get()]);
    const prev = pz.exists ? pz.data() : {};
    const stops = snap.docs.map(d => d.data()).sort((a, c) => (a.orden || 0) - (c.orden || 0) || (a.salio || a.creado || 0) - (c.salio || c.creado || 0));
    if (!stops.length && !(prev.vuelta && prev.activo)) return cerrar('sin pedidos'); // fuera de servicio: no se guarda
    if (tpos <= (prev.t || 0)) return cerrar('repetida'); // llegó una posición más vieja que la que ya hay (envíos fuera de orden)
    const rumbo = hdg !== null ? Math.round(hdg) : (prev.hdg || 0), pos = { lat, lng };
    await col('pos').doc(k).set({ name, lat, lng, hdg: rumbo, t: tpos, activo: true, via: 'traccar' }, { merge: true });
    await Promise.all(stops.map((o, i) => !o.track ? null : col('track').doc(o.track).update({
      moto: { lat, lng, hdg: rumbo, t: tpos }, antes: i, etaMin: etaMin(pos, stops.slice(0, i + 1).map(x => x.geo)), estado: o.llegoT ? 'llego' : 'camino', repartidor: name, upd: now
    }).catch(() => { })));
    return cerrar('ok');
  } catch (e) { console.error('ubicacion', e.message); return cerrar('error', 500); }
});

/* Pedidos de Fudo: pasan de la bandeja (inbox) a «pedidos» en el servidor, aunque nadie tenga el panel abierto. Ver importar.js. */
exports.importarFudo = require('./importar')(REGION, LOCAL);
