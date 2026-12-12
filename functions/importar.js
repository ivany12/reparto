/* Reparto · importarFudo (servidor).
   La extensión de Fudo de la caja deja cada pedido de MOTOO en la bandeja reparto/shivos/inbox/f<id>.
   Antes solo lo pasaba a «pedidos» el panel, y si nadie tenía el panel abierto el pedido no le llegaba al repartidor.
   Ahora lo hace esta función apenas se escribe la bandeja, haya o no algo abierto. Es la misma lógica que importarFudo/crearPedido de index.html.
   El panel queda de respaldo: solo toma lo que siga en la bandeja después de 25 s (por si esta función no está subida o falló). */
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { getFirestore } = require('firebase-admin/firestore');
const crypto = require('crypto');

const TRACK_ESTADO = { cocina: 'preparando', listo: 'listo', camino: 'camino', entregado: 'entregado', cancelado: 'cancelado' };
const BASE_FALLBACK = { lat: -34.6045, lng: -58.4895 };
const AR_MS = 3 * 3600000; // Argentina: UTC-3 fijo (sin horario de verano)

const dayKey = t => new Date(t - AR_MS).toISOString().slice(0, 10);
const startOfDayAR = t => Date.parse(dayKey(t) + 'T00:00:00Z') + AR_MS;
const firstName = n => String(n || '').trim().split(/\s+/)[0] || '';
function token() {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.randomBytes(12);
  return Array.from(b, x => A[x % A.length]).join('');
}

/* ── geocodificación: copia de geo.js (Georef + OpenStreetMap, con las direcciones ubicadas a mano) ── */
const BOX = { lat: [-35.2, -34.2], lng: [-59.3, -57.9] };
const inBox = p => p && isFinite(p.lat) && isFinite(p.lng) && p.lat > BOX.lat[0] && p.lat < BOX.lat[1] && p.lng > BOX.lng[0] && p.lng < BOX.lng[1];
function dist(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const getJson = async url => {
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'ShivosReparto/1.0 (seguimiento.shivos.com.ar)' } }); clearTimeout(t);
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
};
const ABBR = [[/\b(?:pje|psje)\b\.?/gi, 'Pasaje'], [/\bav\b\.?/gi, 'Avenida'], [/\bgral\b\.?/gi, 'General'], [/\bdr\b\.?/gi, 'Doctor'], [/\bcnel\b\.?/gi, 'Coronel'], [/\bing\b\.?/gi, 'Ingeniero'], [/\bpres\b\.?/gi, 'Presidente'], [/\bsta\b\.?/gi, 'Santa'], [/\bsto\b\.?/gi, 'Santo'], [/\bbv\b\.?/gi, 'Boulevard']];
const normDir = t => { ABBR.forEach(a => { t = t.replace(a[0], a[1]); }); return t.replace(/\s+/g, ' ').trim(); };
const TIPO = /^(pasaje|avenida|calle|boulevard|diagonal|camino)\s+/i;
const fromGeoref = d => {
  const u = d && d.ubicacion;
  if (!u || u.lat == null || !inBox({ lat: u.lat, lng: u.lon })) return null;
  return { lat: +u.lat, lng: +u.lon, src: 'georef', exact: !!(d.altura && d.altura.valor != null) };
};
const fromOsm = x => {
  if (!x || !inBox({ lat: +x.lat, lng: +x.lon })) return null;
  return { lat: +x.lat, lng: +x.lon, src: 'osm', exact: !!(x.address && x.address.house_number) };
};
function parseDir(dir) {
  const t = String(dir || '').replace(/\b[A-Z]\d{4}[A-Z]{3}\b/g, ' ').replace(/\bC\.?P\.?\s*\d{4}\b/gi, ' ');
  const segs = t.split(',').map(x => x.trim()).filter(Boolean);
  const seg = segs.find(x => /\d/.test(x)) || segs[0] || '';
  const nums = []; let m; const re = /\d{1,5}(?!\d)/g;
  while ((m = re.exec(seg))) { if (/^\s*(de\b|º|°)/i.test(seg.slice(m.index + m[0].length))) continue; nums.push({ v: m[0], i: m.index }); }
  const n = nums.find(x => x.v.length >= 3) || nums[0];
  if (!n) return { calle: normDir(seg), altura: '' };
  return { calle: normDir(seg.slice(0, n.i)).replace(/[\s,.]+$/, ''), altura: n.v };
}
function keyDir(dir) {
  const p = parseDir(dir);
  const s = (p.calle + ' ' + p.altura).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\b(avenida|calle|pasaje|boulevard|diagonal|camino)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return 'a' + h.toString(36) + s.length;
}
async function geocode(dir, near, col) {
  dir = String(dir || '').trim();
  if (dir.length < 4) return null;
  const p = parseDir(dir), alt = p.altura ? ' ' + p.altura : '';
  if (p.altura) { // ubicada a mano antes
    const k = keyDir(dir), d = k ? await col('dirs').doc(k).get().catch(() => null) : null;
    if (d && d.exists && isFinite(d.data().lat) && isFinite(d.data().lng)) return { lat: +d.data().lat, lng: +d.data().lng, src: 'guardada' };
  }
  const noTipo = p.calle.replace(TIPO, '');
  const noInit = noTipo.split(' ').filter(w => w.replace(/\./g, '').length > 1).join(' ');
  const w = noInit.split(' ').filter(Boolean);
  const ends = w.length >= 3 ? w[0] + ' ' + w[w.length - 1] : noInit;
  const last = w.length >= 2 && w[w.length - 1].length >= 4 ? w[w.length - 1] : '';
  const uniq = a => [...new Set(a.filter(Boolean))];
  const L0 = uniq([p.calle, noTipo]).map(c => c + alt);
  const L1 = uniq([noInit, ends]).filter(c => !L0.includes(c + alt)).map(c => c + alt);
  const L2 = p.altura && last ? [last + alt] : [];
  const all = [];
  const add = (c, lvl, exact) => { if (c && !(near && dist(c, near) > near.km * 1000)) all.push({ ...c, lvl, exact: exact && c.exact }); };
  const G = 'https://apis.datos.gob.ar/georef/api/direcciones?max=10&direccion=';
  const georef = (qs, lvl, exact) => Promise.all(qs.flatMap(q => ['02', '06'].map(prov => getJson(G + encodeURIComponent(q) + '&provincia=' + prov).then(j => ((j && j.direcciones) || []).forEach(d => add(fromGeoref(d), lvl, exact))))));
  await Promise.all([georef(L0, 0, true), georef(L1, 1, true)]);
  let vb = '';
  if (near) { const dl = near.km / 111, dg = near.km / (111 * Math.cos(near.lat * Math.PI / 180)); vb = '&bounded=1&viewbox=' + [near.lng - dg, near.lat + dl, near.lng + dg, near.lat - dl].map(x => x.toFixed(5)).join(','); }
  if (!all.some(c => c.exact)) {
    for (const q of [...L0, ...L1].slice(0, 3)) {
      const j = await getJson('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&addressdetails=1&countrycodes=ar' + vb + '&q=' + encodeURIComponent(q + ', Buenos Aires'));
      (Array.isArray(j) ? j : []).forEach(x => add(fromOsm(x), 2, true));
    }
  }
  if (!all.length && L2.length) await georef(L2, 3, false);
  const dn = c => near ? dist(c, near) : 0;
  all.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0) || a.lvl - b.lvl || dn(a) - dn(b));
  const r = all[0];
  return r ? { lat: r.lat, lng: r.lng, src: r.src, ...(r.exact ? {} : { aprox: true }) } : null;
}

/* Repartidor elegido a propósito para los pedidos «Enviado» (autoRider). Si no hay, queda en Listos y sale cuando toca «Salir». */
function riderAuto(LOC) {
  const r = Object.entries(LOC.riders || {});
  const pick = LOC.autoRider && r.find(([k]) => k === LOC.autoRider);
  return pick ? { name: pick[1], email: pick[0].replace(/,/g, '.') } : null;
}

module.exports = function (REGION, LOCAL) {
  return onDocumentWritten({ document: 'reparto/{l}/inbox/{d}', region: REGION, timeoutSeconds: 60 }, async ev => {
    if (ev.params.l !== LOCAL) return;
    const after = ev.data && ev.data.after;
    if (!after || !after.exists) return; // se borró (ya se importó)
    const x = after.data();
    if (!x || !x.fudo) return;
    const db = getFirestore();
    const locRef = db.collection('reparto').doc(LOCAL);
    const col = n => locRef.collection(n);
    const LOC = (await locRef.get()).data() || {};
    const id = 'f' + x.fudo, now = Date.now();
    const f = { nombre: String(x.nombre || 'Cliente'), tel: String(x.tel || ''), dir: String(x.dir || ''), depto: String(x.depto || ''), cobrar: Math.max(0, Math.round(+x.cobrar || 0)) };
    const rd = x.enviado ? riderAuto(LOC) : null;

    const cur = await col('pedidos').doc(id).get();
    if (cur.exists) {
      // ya existe: se actualizan los datos y, si en Fudo avanzó, el estado (igual que el panel)
      const o = cur.data();
      if (o.estado === 'cocina' || o.estado === 'listo') {
        const p = { nombre: f.nombre, tel: f.tel, dir: f.dir, depto: f.depto || o.depto || '', cobrar: f.cobrar, pagoFudo: x.pago || '', upd: now };
        const tp = { nombre: firstName(f.nombre), dir: f.dir + (p.depto ? ' · ' + p.depto : ''), upd: now };
        if (f.dir !== o.dir) { const g = await geocode(f.dir, zona(LOC), col); if (g) { p.geo = g; tp.dest = { lat: g.lat, lng: g.lng }; } }
        if (x.enviado && rd) {
          const enCamino = await col('pedidos').where('estado', '==', 'camino').where('repartidorEmail', '==', rd.email).get();
          Object.assign(p, { estado: 'camino', avisarNuevo: true, repartidor: rd.name, repartidorEmail: rd.email, salio: now, orden: enCamino.size, ...(o.listoT ? {} : { listoT: now }) });
          Object.assign(tp, { estado: TRACK_ESTADO.camino, repartidor: rd.name, salio: now });
        } else if ((x.listo || x.enviado) && o.estado === 'cocina') {
          Object.assign(p, { estado: 'listo', listoT: now });
          tp.estado = TRACK_ESTADO.listo;
        }
        await col('pedidos').doc(id).update(p);
        if (o.track) await col('track').doc(o.track).update(tp).catch(() => { });
      }
    } else {
      const geo = await geocode(f.dir, zona(LOC), col);
      const tok = token();
      const estado = rd ? 'camino' : (x.listo || x.enviado) ? 'listo' : 'cocina';
      const orden = rd ? (await col('pedidos').where('estado', '==', 'camino').where('repartidorEmail', '==', rd.email).get()).size : 0;
      // número del día: en una transacción, para no repetirlo si entran varios a la vez
      const creado = await db.runTransaction(async tx => {
        const ya = await tx.get(col('pedidos').doc(id));
        if (ya.exists) return false; // lo creó el panel mientras tanto
        const hoy = await tx.get(col('pedidos').where('creado', '>=', startOfDayAR(now)));
        let num = 0; hoy.forEach(d => { num = Math.max(num, +d.data().num || 0); }); num++;
        const o = { id, num, nombre: f.nombre, tel: f.tel, dir: f.dir, depto: f.depto, nota: '', cobrar: f.cobrar, estado, track: tok, creado: now, upd: now, repartidor: '', repartidorEmail: '', linkEnviado: null, fudo: x.fudo, pagoFudo: x.pago || '', servidor: true,
          ...(estado !== 'cocina' ? { listoT: now } : {}), ...(rd ? { avisarNuevo: true, repartidor: rd.name, repartidorEmail: rd.email, salio: now, orden } : {}), ...(geo ? { geo } : {}) };
        tx.set(col('pedidos').doc(id), o);
        tx.set(col('track').doc(tok), { tok, pedidoId: id, num, nombre: firstName(f.nombre), dir: f.dir + (f.depto ? ' · ' + f.depto : ''), estado: TRACK_ESTADO[estado], local: LOC.nombre || '', tel: LOC.tel || '', color: LOC.color || '', antes: 0, upd: now, ...(rd ? { repartidor: rd.name, salio: now } : {}), ...(geo ? { dest: { lat: geo.lat, lng: geo.lng } } : {}) });
        return true;
      });
      console.log('importarFudo', id, creado ? 'creado (' + estado + ')' : 'ya existía');
    }
    // se saca de la bandeja solo si no la volvieron a escribir mientras tanto (si cambió, este mismo trigger corre de nuevo)
    await db.runTransaction(async tx => {
      const d = await tx.get(after.ref);
      if (d.exists && (d.data().t || 0) === (x.t || 0)) tx.delete(after.ref);
    });
  });
};

function zona(LOC) {
  const b = LOC.base || BASE_FALLBACK, r = +LOC.radio;
  return { lat: b.lat, lng: b.lng, km: r > 0 ? r : 6 };
}
