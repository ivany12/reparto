/* SHIVO'S Tareas · conexión con Firebase.
   La app de tareas se escribió para la base de datos de Claude (db / assets / downloads).
   Acá se reemplazan esas tres piezas por Firestore (reparto/{local}/tareas), con login de Google del equipo. Módulo ES. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, getDoc, getDocs, setDoc, updateDoc, onSnapshot, query, where, limit as qLimit, FieldPath } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const LOCAL = window.REPARTO_LOCAL || 'shivos';
const OWNER = (window.REPARTO_OWNER || '').toLowerCase();
const COL = 'tareas';
const app = initializeApp(window.FIREBASE_CONFIG);
const auth = getAuth(app);
let db;
try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { db = initializeFirestore(app, {}); }

/* ---------- traducción de rutas y errores ---------- */
const dref = path => {
  const [c, id] = String(path).split('/');
  if (c === 'config') return doc(db, 'reparto', LOCAL, COL, 'config');
  if (c === 'days') return doc(db, 'reparto', LOCAL, COL, 'day_' + id);
  throw new Error('ruta desconocida: ' + path);
};
const cref = () => collection(db, 'reparto', LOCAL, COL);
const mapErr = (e, forUpdate) => {
  const c = String((e && e.code) || '').replace('firestore/', '');
  const code = forUpdate && c === 'not-found' ? 'invalid_argument' : c === 'resource-exhausted' ? 'quota_exceeded' : c.replace(/-/g, '_') || 'error';
  const o = new Error((e && e.message) || code); o.code = code; return o;
};
/* Sin undefined (Firestore no lo admite). */
const clean = v => {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) if (x !== undefined) o[k] = clean(x); return o; }
  return v;
};
/* update({runs:{a:{x:1}}}) mezcla en profundidad (como la base de Claude): se pasa a rutas de campo. */
const flat = (obj, pre = [], out = []) => {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) { if (Object.keys(v).length) flat(v, [...pre, k], out); }
    else out.push([[...pre, k], clean(v)]);
  }
  return out;
};
const wrap = snap => ({ id: snap.id, exists: snap.exists(), data: () => snap.data(), metadata: snap.metadata });

const dbNS = {
  doc: path => {
    const r = dref(path);
    return {
      onSnapshot: (cb, errCb) => onSnapshot(r, { includeMetadataChanges: true }, s => cb(wrap(s)), e => errCb && errCb(mapErr(e))),
      get: () => getDoc(r).then(wrap).catch(e => { throw mapErr(e); }),
      set: data => setDoc(r, clean(data)).catch(e => { throw mapErr(e); }),
      update: patch => {
        const f = flat(patch); if (!f.length) return Promise.resolve();
        const args = []; f.forEach(([p, v]) => args.push(new FieldPath(...p), v));
        return updateDoc(r, ...args).catch(e => { throw mapErr(e, true); });
      }
    };
  },
  collection: name => {
    if (name !== 'days') throw new Error('colección desconocida: ' + name);
    const cons = [];
    const b = {
      where: (f, op, v) => { cons.push(where(f, op, v)); return b; },
      limit: n => { cons.push(qLimit(n)); return b; },
      get: () => getDocs(query(cref(), ...cons))
        .then(s => ({ docs: s.docs.filter(d => d.id.startsWith('day_')).map(d => ({ id: d.id.slice(4), data: () => d.data() })) }))
        .catch(e => { throw mapErr(e); })
    };
    return b;
  }
};

/* Fotos: se guardan como imagen chica dentro de un documento (la app las achica a ~1100 px antes de subir). */
const assetsNS = {
  upload: blob => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onerror = () => rej(Object.assign(new Error('lectura'), { code: 'read_error' }));
    fr.onload = () => {
      const img = String(fr.result);
      if (img.length > 900000) return rej(Object.assign(new Error('grande'), { code: 'too_large' }));
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      IMG.set(id, img);
      setDoc(doc(db, 'reparto', LOCAL, COL, 'img_' + id), { img, t: Date.now() })
        .then(() => res({ id, url: img, sizeBytes: img.length, contentType: blob.type || 'image/jpeg' }))
        .catch(e => rej(mapErr(e)));
    };
    fr.readAsDataURL(blob);
  })
};
const IMG = new Map();
const loadImg = el => {
  const id = el.getAttribute('data-blob'); if (!id || el.dataset.ld === id) return; el.dataset.ld = id;
  if (IMG.has(id)) { el.src = IMG.get(id); return; }
  getDoc(doc(db, 'reparto', LOCAL, COL, 'img_' + id)).then(s => { if (s.exists()) { IMG.set(id, s.data().img); el.src = s.data().img; } }).catch(() => { });
};
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches && n.matches('img[data-blob]')) loadImg(n); if (n.querySelectorAll) n.querySelectorAll('img[data-blob]').forEach(loadImg); } })
  .observe(document.documentElement, { childList: true, subtree: true });

const downloadsNS = {
  save: ({ filename, data }) => new Promise(res => {
    const txt = String(data == null ? '' : data);
    const blob = new Blob([txt.charCodeAt(0) === 0xFEFF ? txt : '﻿' + txt], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename || 'tareas.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); res(); }, 500);
  })
};

/* ---------- pantalla de acceso (login de Google + carga inicial) ---------- */
const ov = document.createElement('div');
ov.id = 'gate';
ov.style.cssText = 'position:fixed;inset:0;z-index:200;background:#000;color:#FFF6D6;display:flex;align-items:center;justify-content:center;padding:24px;font-family:"Segoe UI",system-ui,sans-serif';
document.body.appendChild(ov);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const card = (h, p, extra) => { ov.style.display = 'flex'; ov.innerHTML = `<div style="max-width:460px;width:100%;text-align:center;display:flex;flex-direction:column;gap:16px"><div style="font-family:HV,Impact,sans-serif;font-size:44px;color:#F1BB00;line-height:1">SHIVO'S TAREAS</div><div style="font-family:HV,Impact,sans-serif;font-size:24px">${esc(h)}</div><div style="color:#a29a82;font-size:15px;line-height:1.4">${p || ''}</div>${extra || ''}</div>`; };
const btn = (id, t, ghost) => `<button id="${id}" style="min-height:60px;border-radius:16px;font-family:HV,Impact,sans-serif;font-size:22px;letter-spacing:.04em;border:0;cursor:pointer;background:${ghost ? '#272727' : '#F1BB00'};color:${ghost ? '#FFF6D6' : '#000'}">${esc(t)}</button>`;
const login = () => { const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return signInWithPopup(auth, p).catch(e => { if (/popup-blocked|cancelled-popup|operation-not-supported/.test(e.code)) return signInWithRedirect(auth, p); }); };
const outBtn = () => { const b = ov.querySelector('#out'); if (b) b.onclick = () => signOut(auth).then(() => location.reload()); };

let started = false;
async function start(user) {
  if (started) return; started = true;
  const email = (user.email || '').toLowerCase();
  card('Conectando…', esc(email));
  /* ¿La cuenta es del equipo? (solo el equipo puede leer el local) */
  try { await getDoc(doc(db, 'reparto', LOCAL)); }
  catch (e) {
    if (e.code === 'permission-denied') { started = false; card('Esta cuenta no tiene acceso', 'Entraste con <b>' + esc(email) + '</b>. Entrá con una cuenta del equipo de Shivos.', btn('out', 'CAMBIAR DE CUENTA')); outBtn(); return; }
    /* sin internet: si ya se usó antes, sigue con lo guardado en el aparato */
  }
  /* ¿Está cargada la configuración (personas y tareas)? */
  let exists = true;
  try { exists = (await getDoc(doc(db, 'reparto', LOCAL, COL, 'config'))).exists(); }
  catch (e) {
    if (e.code === 'permission-denied') { started = false; card('Falta publicar las reglas', 'La base todavía no tiene permiso para las tareas. Hay que publicar las reglas de Firestore (lo hace Ivan una sola vez).', btn('out', 'CAMBIAR DE CUENTA', true)); outBtn(); return; }
  }
  if (!exists) {
    if (email !== OWNER) { started = false; card('Falta la configuración inicial', 'Todavía no se cargaron las personas y las tareas. Tiene que entrar Ivan para cargarlas.', btn('out', 'CAMBIAR DE CUENTA', true)); outBtn(); return; }
    card('Cargar configuración inicial', 'Subí el archivo <b>tareas-config.json</b> (o pegá su contenido). Se hace una sola vez.',
      `<input type="file" id="cf" accept=".json,application/json" style="background:#1b1b1b;border:2px solid #303030;border-radius:12px;padding:12px;color:#FFF6D6"><textarea id="ct" rows="4" placeholder="…o pegá acá el contenido" style="background:#1b1b1b;border:2px solid #303030;border-radius:12px;padding:12px;color:#FFF6D6;font:inherit"></textarea><div id="cm" style="color:#FF5A4D;min-height:18px"></div>${btn('cg', 'CARGAR')}`);
    const fin = ov.querySelector('#cf'), ta = ov.querySelector('#ct'), msg = ov.querySelector('#cm');
    fin.onchange = () => { const f = fin.files && fin.files[0]; if (f) f.text().then(t => { ta.value = t; }); };
    await new Promise(done => {
      ov.querySelector('#cg').onclick = async () => {
        try {
          const o = JSON.parse(ta.value); if (!o || !Array.isArray(o.staff) || !Array.isArray(o.tasks)) throw new Error('El archivo no tiene personas y tareas.');
          await setDoc(doc(db, 'reparto', LOCAL, COL, 'config'), clean(o)); done();
        } catch (e) { msg.textContent = 'No se pudo cargar: ' + (e.message || e.code || 'error'); }
      };
    });
  }
  ov.style.display = 'none'; ov.innerHTML = '';
  window.__tsR({ db: dbNS, assets: assetsNS, downloads: downloadsNS });
}

card('Entrá con tu cuenta', 'Se pide una sola vez en cada tablet.', btn('lg', 'ENTRAR CON GOOGLE'));
ov.addEventListener('click', e => { if (e.target && e.target.id === 'lg') login(); });
getRedirectResult(auth).catch(() => { });
onAuthStateChanged(auth, u => { if (u) start(u); else { started = false; card('Entrá con tu cuenta', 'Se pide una sola vez en cada tablet.', btn('lg', 'ENTRAR CON GOOGLE')); } });
