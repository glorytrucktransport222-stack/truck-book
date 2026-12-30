/* Saves records on this device, logs in, and syncs with the Google Sheet. */
{
const URL_ = () => window.TRUCK_SYNC_URL || '';
const $ = i => document.getElementById(i);
const book = window.book = { role: null, waiting: 0, last: 0, state: '', notices: [] };

/* ---------- storage on this device ---------- */
const open = new Promise((ok, no) => {
  const r = indexedDB.open('truck-trip-book', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('docs'); r.result.createObjectStore('kv'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const tx = async (stores, mode, f) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction(stores, mode); const v = f(t); t.oncomplete = () => ok(v && 'result' in v ? v.result : undefined); t.onerror = t.onabort = () => no(t.error); }); };
const kvGet = k => tx(['kv'], 'readonly', t => t.objectStore('kv').get(k));
const kvSet = (k, v) => tx(['kv'], 'readwrite', t => t.objectStore('kv').put(v, k));

// path -> {d: data, r: number on the Sheet, x: deleted, q: waiting marker (0 = sent), t: typed at}
let docs = new Map(), kv = { cursor: 0, token: {}, lock: {}, role: null, last: 0, notices: [] }, seq = Date.now();
async function load() {
  const [keys, vals, saved] = await Promise.all([tx(['docs'], 'readonly', t => t.objectStore('docs').getAllKeys()), tx(['docs'], 'readonly', t => t.objectStore('docs').getAll()), kvGet('state')]);
  docs = new Map(keys.map((k, i) => [k, vals[i]]));
  if (saved) kv = Object.assign(kv, saved);
}
const saveKv = () => kvSet('state', kv);
const put = (path, rec) => { docs.set(path, rec); return tx(['docs'], 'readwrite', t => t.objectStore('docs').put(rec, path)); };
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('truck-trip-book') : null;
if (channel) channel.onmessage = async () => { await load(); show(); fire(); };

/* ---------- the same small database the pages already use ---------- */
const listeners = new Set();
let planned = 0;
const fire = () => { if (planned) return; planned = setTimeout(() => { planned = 0; listeners.forEach(f => f()); }, 0); };
const snap = (path, r) => ({ id: path.slice(path.indexOf('/') + 1), exists: !!r && !r.x, data: () => r && !r.x ? r.d : undefined, metadata: { fromCache: false, hasPendingWrites: false } });
const mayWrite = () => { if (book.role !== 'full') throw { code: 'invalid_argument' }; };
async function write(path, data, del) {
  mayWrite();
  const old = docs.get(path);
  try { await put(path, { d: data, r: old ? old.r : 0, x: !!del, q: ++seq, t: Date.now() }); }
  catch (e) { if (old) docs.set(path, old); else docs.delete(path); throw { code: e && e.name === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable' }; }
  if (channel) channel.postMessage(1);
  fire(); show(); syncSoon();
}
const doc = path => ({
  id: path.slice(path.indexOf('/') + 1), path,
  get: async () => snap(path, docs.get(path)),
  set: d => write(path, JSON.parse(JSON.stringify(d))),
  update: async d => { const r = docs.get(path); if (!r || r.x) throw { code: 'invalid_argument' }; return write(path, Object.assign({}, r.d, JSON.parse(JSON.stringify(d)))); },
  delete: async () => { const r = docs.get(path); if (r && !r.x) return write(path, r.d, true); }
});
const query = (col, tests) => {
  const list = () => { const out = []; docs.forEach((r, p) => { if (!r.x && p.startsWith(col + '/') && tests.every(([f, v]) => r.d[f] === v)) out.push(snap(p, r)); }); return { docs: out, size: out.length, empty: !out.length, metadata: { fromCache: false } }; };
  return {
    where: (f, op, v) => query(col, tests.concat([[f, v]])),
    get: async () => list(),
    onSnapshot: next => { let on = true; const f = () => on && next(list()); listeners.add(f); setTimeout(f, 0); return () => { on = false; listeners.delete(f); }; },
    doc: id => doc(col + '/' + (id || Date.now().toString(36) + Math.random().toString(36).slice(2, 10)))
  };
};
const db = { doc, collection: c => query(c, []) };
/** The same receipt typed on two devices gets the same record name, so it is counted once. */
book.nameFor = (col, wish) => { const id = String(wish).replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 100), r = docs.get(col + '/' + id); return id && !(r && !r.x) ? id : undefined; };

/* ---------- sync ---------- */
let running = false, again = false, timer = 0, redraw = false, drawing = false;
const syncSoon = () => { clearTimeout(timer); timer = setTimeout(sync, 800); };
async function call(body, ms = 45000) {
  if (!URL_()) throw { code: 'nolink' };
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(URL_(), { method: 'POST', body: JSON.stringify(body), signal: c.signal, redirect: 'follow' }); // plain text: no preflight
    if (!r.ok) throw 0;
    return await r.json();
  } catch { throw { code: 'offline' }; } finally { clearTimeout(t); }
}
// Records typed before a log out are still sent, so they do not wait for the next login.
const syncAs = () => book.role || (kv.token.full && [...docs.values()].some(r => r.q) ? 'full' : null);
async function sync() {
  clearTimeout(timer);
  if (!syncAs() || !kv.token[syncAs()]) return;
  if (running) { again = true; return; }
  running = true; book.state = 'busy'; show();
  try {
    for (let round = 0; round < 60; round++) {
      const role = syncAs(); if (!role || !kv.token[role]) break; const mine = role === 'full' ? [...docs].filter(([, r]) => r.q).slice(0, 100) : [];
      const sent = new Map(mine.map(([p, r]) => [p, r.q]));
      const a = await call({ action: 'sync', token: kv.token[role], since: kv.cursor, changes: mine.map(([path, r]) => ({ path, data: r.d, base: r.r, del: r.x, at: r.t })) });
      if (!a.ok) { if (a.error === 'login') { delete kv.token[role]; await saveKv(); logOut('Please log in again.'); return; } throw { code: a.error }; }
      const batch = new Map(), gone = [];
      for (const k of a.acks) {
        const r = docs.get(k.path); if (!r) continue;
        if (k.result === 'refused') { book.notices.push('One record could not be saved to the Sheet: ' + k.path); }
        if (k.result === 'merged' && k.path.startsWith('trips/')) book.notices.push('Ticket ' + r.d.ticket + ' was typed on both your devices. It is counted once.');
        if (k.result === 'merged' && k.path.startsWith('fuel/')) book.notices.push('The same fuel (' + r.d.litres + ' litres for ' + r.d.truck + ') was typed on both your devices. It is counted once.');
        if (r.q === sent.get(k.path)) { if (k.result === 'moved') gone.push(k.path); else batch.set(k.path, { ...r, q: 0 }); }
      }
      for (const c of a.changes) {
        const r = batch.get(c.path) || docs.get(c.path);
        if (r && r.q && !gone.includes(c.path)) { if (sent.has(c.path)) batch.set(c.path, { ...r, r: c.rev }); continue; } // changed again while syncing: it goes next round
        batch.set(c.path, { d: c.data || {}, r: c.rev, x: !!c.del, q: 0, t: 0 });
      }
      kv.cursor = a.rev; kv.last = Date.now(); kv.notices = book.notices = [...new Set(book.notices)].slice(-20);
      await tx(['docs', 'kv'], 'readwrite', t => { const s = t.objectStore('docs'); gone.forEach(p => { if (!batch.has(p)) s.delete(p); }); batch.forEach((r, p) => s.put(r, p)); t.objectStore('kv').put(kv, 'state'); });
      gone.forEach(p => docs.delete(p)); batch.forEach((r, p) => { const now = docs.get(p); docs.set(p, now && now.q && !sent.has(p) ? now : now && now.q > (sent.get(p) || 0) ? { ...now, r: r.r } : r); });
      if (batch.size || gone.length) { fire(); if (channel) channel.postMessage(1); }
      redraw = role === 'full' && !!a.pages;
      if (role !== syncAs() || !(role === 'full' && [...docs.values()].some(r => r.q))) break;
    }
    book.state = 'ok';
    if (redraw && !drawing) { drawing = true; call({ action: 'pages', token: kv.token.full }, 300000).catch(() => {}).then(() => { drawing = false; }); } // the Sheet redraws its pages; nothing here waits for it
  } catch (e) { book.state = e && e.code || 'offline'; if (book.state !== 'nolink') timer = setTimeout(sync, 30000); }
  finally { running = false; show(); if (again) { again = false; syncSoon(); } }
}
book.sync = sync;
addEventListener('online', sync);
addEventListener('offline', () => show());
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { if (!document.hidden && navigator.onLine) sync(); }, 30000);

function show() {
  const n = book.waiting = [...docs.values()].filter(r => r.q).length, el = $('sync'); if (!el || !book.role) return;
  const when = kv.last ? new Date(kv.last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const last = when ? 'Last synced ' + when : 'Not synced yet', wait = n + (n === 1 ? ' record' : ' records') + ' waiting to sync';
  const off = !navigator.onLine || book.state === 'offline';
  el.textContent = book.role === 'guest' ? (off ? (when ? 'No internet. Showing what was saved on ' + when : 'No internet yet. Connect once to see the records.') : book.state === 'busy' && !when ? 'Getting the records…' : last)
    : book.state === 'nolink' ? 'Saved on this device. The Google Sheet is not connected yet.' : off ? (n ? 'No internet. ' + wait + '. They are safe on this device.' : 'No internet. ' + last) : book.state === 'busy' && n ? 'Sending ' + n + (n === 1 ? ' record…' : ' records…') : n ? wait + '. ' + last : last;
  $('refresh').disabled = book.state === 'busy';
  const box = $('notices'); box.hidden = !book.notices.length || book.role !== 'full';
  box.firstElementChild.textContent = book.notices.join(' ');
}

/* ---------- log out when nobody touches the app ---------- */
const LIMIT = 5 * 60000, WARN = 30000;
let touched = 0;
const lastTouch = () => { let t = touched; try { t = Math.max(t, Number(localStorage.getItem('truck-touch')) || 0); } catch {} return t > Date.now() + 60000 ? 0 : t; };
const touch = force => { const n = Date.now(); if (!force && n - touched < 1000) return; touched = n; try { localStorage.setItem('truck-touch', n); } catch {} $('idle').hidden = true; };
function idleCheck() {
  if (!book.role) return true;
  const left = LIMIT - (Date.now() - lastTouch());
  if (left <= 0) { $('idle').hidden = true; const n = [...docs.values()].filter(r => r.q).length, was = book.role; logOut('Logged out after 5 minutes without use.' + (was === 'full' && n ? ' ' + n + (n === 1 ? ' record is' : ' records are') + ' safe on this device and will be sent when there is internet.' : '')); sync(); return true; }
  const home = document.querySelector('dialog[open]') || $('app'); if ($('idle').parentNode !== home) home.append($('idle'));
  $('idle').hidden = left > WARN;
  if (left <= WARN) $('idleT').textContent = 'You will be logged out in ' + Math.ceil(left / 1000) + ' seconds.';
  return false;
}
for (const e of ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove']) addEventListener(e, x => { if (x.isTrusted && book.role && !(x.target.closest && x.target.closest('#idle')) && !idleCheck()) touch(); }, { capture: true, passive: true });
addEventListener('click', x => { if (x.isTrusted && x.target.closest && x.target.closest('#idle button') && !idleCheck()) touch(true); });
setInterval(idleCheck, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); });

/* ---------- login ---------- */
const enc = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function stretch(pw, salt) { const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']); return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 150000 }, k, 256)); }
let ready, started = false; const gate = new Promise(r => { ready = r; });
function enter(role) {
  touch(true); book.role = kv.role = role; saveKv(); document.body.classList.toggle('guest', role === 'guest');
  $('login').hidden = true; $('app').hidden = false; $('who').textContent = role === 'guest' ? 'Guest, view only' : '';
  if (!started) { started = true; ready(db); } else fire();
  dispatchEvent(new Event('book-role')); show(); sync();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
function logOut(message) {
  book.role = kv.role = null; saveKv(); $('app').hidden = true; $('login').hidden = false; $('pw').value = '';
  document.querySelectorAll('dialog[open]').forEach(d => d.close()); $('lE').textContent = message || ''; $('lE').hidden = !message;
}
let wanted = 'full';
const pick = r => { wanted = r; $('asMe').setAttribute('aria-pressed', r === 'full'); $('asGuest').setAttribute('aria-pressed', r === 'guest'); };
addEventListener('DOMContentLoaded', async () => {
  $('asMe').onclick = () => { pick('full'); $('pw').focus(); }; $('asGuest').onclick = () => { pick('guest'); $('pw').focus(); };
  $('refresh').onclick = sync; $('out').onclick = () => logOut('');
  $('noticeOk').onclick = () => { book.notices = kv.notices = []; saveKv(); show(); };
  $('see').onclick = () => { const s = $('pw').type === 'password'; $('pw').type = s ? 'text' : 'password'; $('see').textContent = s ? 'Hide' : 'Show'; };
  $('lForm').onsubmit = async e => {
    e.preventDefault(); const pw = $('pw').value.trim(), role = wanted, say = m => { $('lE').textContent = m; $('lE').hidden = false; };
    if (!pw) return say('Type the password.');
    $('lGo').disabled = true; $('lGo').textContent = 'Checking…'; $('lE').hidden = true;
    try {
      let a; try { a = await call({ action: 'login', role, password: pw }, 30000); } catch (x) { a = { error: x.code }; }
      if (a.ok) {
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
        kv.token[role] = a.token; kv.lock[role] = { salt, hash: await stretch(pw, salt) }; await saveKv(); $('pw').value = ''; return enter(role);
      }
      if (a.error === 'offline') { // the device already knows this login
        const l = kv.lock[role];
        if (!l || !kv.token[role]) return say('No internet. The first login on a device needs internet.');
        return await stretch(pw, l.salt) === l.hash ? ($('pw').value = '', enter(role)) : say('That password is not right.');
      }
      say({ password: 'That password is not right.', wait: 'Too many wrong tries. Wait 10 minutes and try again.', setup: 'No passwords have been set in the Google Sheet yet.', nolink: 'The app is not connected to the Google Sheet yet.' }[a.error] || 'The Google Sheet did not answer. Please try again.');
    } finally { $('lGo').disabled = false; $('lGo').textContent = 'Log in'; }
  };
  try { await load(); } catch { $('lE').textContent = 'This browser is not letting the app save on the device. Do not use private browsing.'; $('lE').hidden = false; $('login').hidden = false; return; }
  book.notices = kv.notices || [];
  if (kv.role && kv.token[kv.role] && Date.now() - lastTouch() < LIMIT) enter(kv.role); else { kv.role = null; saveKv(); $('login').hidden = false; sync(); }
});

/* ---------- bring records in from a file, or keep a copy ---------- */
book.copy = () => JSON.stringify({ app: 'truck-trip-book', docs: Object.fromEntries([...docs].filter(([, r]) => !r.x).map(([p, r]) => [p, r.d])) });
book.bringIn = async text => {
  mayWrite(); const j = JSON.parse(text); if (j.app !== 'truck-trip-book' || !j.docs) throw 0;
  let n = 0; for (const [p, d] of Object.entries(j.docs)) if (/^(trips|fuel|costs|months|trucks|drivers)\/[\w.-]{1,120}$/.test(p) && d && typeof d === 'object' && !docs.has(p)) { await put(p, { d, r: 0, x: false, q: ++seq, t: d.at || 1 }); n++; }
  fire(); show(); sync(); return n;
};

/* ---------- what the pages ask for ---------- */
const downloads = { save: async ({ filename, data }) => { const u = URL.createObjectURL(new Blob([data])), a = document.createElement('a'); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); } };
window.claude = { use: async n => n === 'db' ? gate : n === 'downloads' ? downloads : null };
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
