/* VICE RIDE — cruscotto synthwave per la Ninja 1000SX (web app per iPhone)
   GPS: velocità, distanza, percorso · Giroscopio: piega stimata · Radio · Fine giro · Trofei · Parcheggio */
'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('vr_' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vr_' + k, JSON.stringify(v)); } catch {} }
};
const show = id => { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id)); };
const toast = (t, ms = 2200) => { const e = $('toast'); e.textContent = t; e.classList.add('on'); setTimeout(() => e.classList.remove('on'), ms); };
const pad = n => String(n).padStart(2, '0');
const fmtT = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`; };
const R2D = 180 / Math.PI, D2R = Math.PI / 180;
function hav(a, b) { // distanza in metri
  const R = 6371000, dLa = (b.lat - a.lat) * D2R, dLo = (b.lon - a.lon) * D2R;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * D2R) * Math.cos(b.lat * D2R);
  const x = Math.cos(a.lat * D2R) * Math.sin(b.lat * D2R) - Math.sin(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.cos((b.lon - a.lon) * D2R);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}

/* ── SUONI (sintetizzati, niente file) ─────────────────── */
let ac;
function audio() { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); return ac; }
function bell(f, t0, d = 0.5, v = 0.25) {
  const a = audio(), o = a.createOscillator(), m = a.createOscillator(), mg = a.createGain(), g = a.createGain();
  o.frequency.value = f; m.frequency.value = f * 3.5; mg.gain.value = f * 2;
  m.connect(mg); mg.connect(o.frequency); o.connect(g); g.connect(a.destination);
  const t = a.currentTime + t0; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.005); g.gain.exponentialRampToValueAtTime(0.001, t + d);
  o.start(t); m.start(t); o.stop(t + d); m.stop(t + d);
}
const jingle = () => [69, 73, 76, 81, 85].forEach((n, i) => bell(440 * 2 ** ((n - 69) / 12), i * 0.1, 0.6));
const fanfare = () => [67, 72, 76, 79, 84].forEach((n, i) => bell(440 * 2 ** ((n - 69) / 12), i * 0.12, i === 4 ? 1.4 : 0.5, 0.3));
const blip = () => bell(1320, 0, 0.15, 0.15);

/* ── STATO DEL GIRO ────────────────────────────────────── */
let ride = null, watchId = null, wakeLock = null, tick = null;
let gyro = { base: null, omega: 0, lean: 0 };      // base = gravità a moto dritta (calibrazione)

function newRide() {
  return { start: Date.now(), pts: [], dist: 0, vmax: 0, leanL: 0, leanR: 0, curves: 0, inCurve: false, moving: 0, last: null,
    pass: store.get('pass', false), weather: null, from: '', to: '', photos: 0, stopSince: 0 };
}

/* GPS */
function onPos(p) {
  $('gpsState').textContent = `GPS ±${Math.round(p.coords.accuracy)} m`;
  if (!ride) return;
  const c = p.coords, now = p.timestamp;
  if (c.accuracy > 50) return;                       // scarta letture imprecise
  const pt = { lat: c.latitude, lon: c.longitude, t: now };
  let v = (c.speed != null && c.speed >= 0) ? c.speed : null;
  if (ride.last) {
    const d = hav(ride.last, pt), dt = (now - ride.last.t) / 1000;
    if (v == null && dt > 0) v = d / dt;
    if (d > 2 && d < 500) { ride.dist += d; ride.pts.push([+pt.lat.toFixed(6), +pt.lon.toFixed(6), Math.round(v * 3.6), Math.round(gyro.lean)]); }
    if ((v || 0) > 2) ride.moving += dt;
  } else { ride.pts.push([+pt.lat.toFixed(6), +pt.lon.toFixed(6), 0, 0]); const r0 = ride;
    placeName(pt).then(n => { r0.from = n; setTitle(); }); weatherAt(pt).then(w => { r0.weather = w; setTitle(); }); }
  ride.last = pt;
  ride.v = v || 0;
  ride.vmax = Math.max(ride.vmax, ride.v * 3.6);
  store.set('park', { lat: pt.lat, lon: pt.lon, t: now });   // l'ultimo punto diventa il parcheggio
}

/* GIROSCOPIO → piega stimata: lean = atan(v · ω_imbardata / g) */
function onMotion(e) {
  const gr = e.accelerationIncludingGravity, rr = e.rotationRate;
  if (!gr || !rr) return;
  if (!gyro.base) { const n = Math.hypot(gr.x, gr.y, gr.z) || 1; gyro.base = [gr.x / n, gr.y / n, gr.z / n]; }
  // rotationRate: alpha=z, beta=x, gamma=y (gradi/s). Proiezione sull'asse verticale calibrato = imbardata
  const w = (rr.beta * gyro.base[0] + rr.gamma * gyro.base[1] + rr.alpha * gyro.base[2]) * D2R;
  gyro.omega = gyro.omega * 0.85 + w * 0.15;
  const v = ride ? ride.v || 0 : 0;
  const target = v > 4 ? Math.atan(v * gyro.omega / 9.81) * R2D : 0;
  gyro.lean = gyro.lean * 0.8 + Math.max(-60, Math.min(60, target)) * 0.2;
  if (ride && v > 4) {
    const a = Math.abs(gyro.lean);
    if (gyro.lean < 0) ride.leanL = Math.max(ride.leanL, a); else ride.leanR = Math.max(ride.leanR, a);
    if (a > 20 && !ride.inCurve) { ride.inCurve = true; ride.curves++; } else if (a < 8) ride.inCurve = false;
  }
}

async function askSensors() {
  try { if (typeof DeviceMotionEvent?.requestPermission === 'function') await DeviceMotionEvent.requestPermission(); } catch {}
  window.addEventListener('devicemotion', onMotion);
}

/* ── DISEGNO HUD ───────────────────────────────────────── */
function drawLean() {
  const c = $('leanC'), x = c.getContext('2d'), W = c.width, H = c.height, cx = W / 2, cy = H - 20, r = H - 50;
  x.clearRect(0, 0, W, H);
  x.lineWidth = 18; x.lineCap = 'round';
  x.strokeStyle = 'rgba(255,255,255,.15)'; x.beginPath(); x.arc(cx, cy, r, Math.PI * 1.17, Math.PI * 1.83); x.stroke();
  const a = gyro.lean, ang = -Math.PI / 2 + a * D2R;
  const grad = x.createLinearGradient(0, 0, W, 0); grad.addColorStop(0, '#ff5fa2'); grad.addColorStop(.5, '#ffd166'); grad.addColorStop(1, '#2de2e6');
  x.strokeStyle = grad; x.beginPath();
  a < 0 ? x.arc(cx, cy, r, ang, -Math.PI / 2) : x.arc(cx, cy, r, -Math.PI / 2, ang); x.stroke();
  // moto stilizzata che si piega
  x.save(); x.translate(cx, cy); x.rotate(a * D2R);
  x.fillStyle = '#ffd166'; x.fillRect(-6, -r + 40, 12, r - 50);
  x.beginPath(); x.arc(0, -r + 40, 16, 0, Math.PI * 2); x.fillStyle = '#ff5fa2'; x.fill();
  x.restore();
  [-45, -30, 30, 45].forEach(d => { const q = -Math.PI / 2 + d * D2R; x.fillStyle = 'rgba(255,255,255,.5)';
    x.beginPath(); x.arc(cx + Math.cos(q) * (r + 22), cy + Math.sin(q) * (r + 22), 3, 0, 7); x.fill(); });
}
function drawTrace(c, pts, opts = {}) {
  const x = c.getContext('2d'), W = c.width, H = c.height; x.clearRect(0, 0, W, H);
  if (pts.length < 2) { x.fillStyle = 'rgba(255,255,255,.4)'; x.font = 'italic 600 22px Kanit'; x.textAlign = 'center'; x.fillText('il percorso apparirà qui', W / 2, H / 2); return; }
  let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
  pts.forEach(p => { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); });
  const k = Math.cos(((la0 + la1) / 2) * D2R), sx = (lo1 - lo0) * k || 1e-5, sy = (la1 - la0) || 1e-5, m = 30;
  const s = Math.min((W - 2 * m) / sx, (H - 2 * m) / sy);
  const P = p => [W / 2 + ((p[1] - (lo0 + lo1) / 2) * k) * s, H / 2 - (p[0] - (la0 + la1) / 2) * s];
  // griglia
  x.strokeStyle = 'rgba(45,226,230,.12)'; x.lineWidth = 1;
  for (let i = 0; i < W; i += 40) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); }
  for (let i = 0; i < H; i += 40) { x.beginPath(); x.moveTo(0, i); x.lineTo(W, i); x.stroke(); }
  // percorso al neon (colore per velocità)
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const [lw, al] of [[14, .18], [5, 1]]) {
    for (let i = 1; i < pts.length; i++) {
      const v = pts[i][2] || 0, f = Math.min(1, v / 130);
      x.strokeStyle = `rgba(${Math.round(45 + 210 * f)},${Math.round(226 - 131 * f)},${Math.round(230 - 68 * f)},${al})`;
      x.lineWidth = lw; x.beginPath(); x.moveTo(...P(pts[i - 1])); x.lineTo(...P(pts[i])); x.stroke();
    }
  }
  const a = P(pts[0]), b = P(pts[pts.length - 1]);
  x.fillStyle = '#6bf28c'; x.beginPath(); x.arc(a[0], a[1], 8, 0, 7); x.fill();
  x.fillStyle = '#ff5fa2'; x.beginPath(); x.arc(b[0], b[1], 9, 0, 7); x.fill();
}

function hudTick() {
  if (!ride) return;
  const d = new Date(); $('clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const kmh = Math.round((ride.v || 0) * 3.6), el = (Date.now() - ride.start) / 1000;
  $('spd').textContent = kmh;
  const st = [20, 50, 80, 110, 140].filter(s => kmh >= s).length;
  $('stars').textContent = '★'.repeat(st) + '☆'.repeat(5 - st);
  $('stars').classList.toggle('siren', st >= 5);
  document.documentElement.style.setProperty('--gridspd', `${Math.max(0.25, 4 - kmh / 35)}s`);
  $('leanNow').textContent = `${Math.abs(Math.round(gyro.lean))}°`;
  $('leanL').textContent = `◀ ${Math.round(ride.leanL)}°`; $('leanR').textContent = `${Math.round(ride.leanR)}° ▶`;
  $('km').textContent = (ride.dist / 1000).toFixed(1);
  $('tm').textContent = fmtT(el);
  $('avg').textContent = ride.moving > 0 ? Math.round(ride.dist / ride.moving * 3.6) : 0;
  document.body.classList.toggle('moving', kmh > 5);
  if (kmh < 3) { ride.stopSince = ride.stopSince || Date.now(); } else ride.stopSince = 0;
  document.body.classList.toggle('stopped', !!ride.stopSince && Date.now() - ride.stopSince > 3000);
  drawLean();
  if (Date.now() % 2000 < 260) drawTrace($('trace'), ride.pts);
}

/* ── INIZIO / FINE ─────────────────────────────────────── */
async function startRide() {
  audio(); jingle();
  await askSensors();
  if (!('geolocation' in navigator)) { toast('GPS non disponibile'); return; }
  ride = newRide(); gyro.base = null; gyro.lean = 0;
  watchId = navigator.geolocation.watchPosition(onPos, e => toast('GPS: ' + (e.code === 1 ? 'permesso negato' : 'segnale debole')),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
  const url = $('radioSel').value, r = $('radio');
  if (url === 'spotify') { if (typeof spotStart === 'function') spotStart(); }
  else if (url) { if (r.paused || r.dataset.url !== url) radioPlay(url); $('radioNow').textContent = '📻 ' + $('radioSel').selectedOptions[0].text;
    fetch(NTFY + coId(), { method: 'POST', body: JSON.stringify({ type: 'radio', url, name: $('radioSel').selectedOptions[0].text }) }).catch(() => {}); }
  show('ride'); setTitle(); tick = setInterval(hudTick, 250);
  toast('Calibrato: tieni la moto dritta per 2 secondi');
  setTimeout(() => { gyro.base = null; }, 1500);     // ricalibra a moto ferma e dritta
}

function stopRide() {
  if (!ride) return;
  clearInterval(tick); navigator.geolocation.clearWatch(watchId);
  window.removeEventListener('devicemotion', onMotion);
  try { wakeLock?.release(); } catch {}
  $('radio').pause();
  const el = (Date.now() - ride.start) / 1000, km = ride.dist / 1000;
  const rec = { id: ride.start, date: ride.start, km: +km.toFixed(2), time: Math.round(el), moving: Math.round(ride.moving),
    vmax: Math.round(ride.vmax), avg: ride.moving > 0 ? Math.round(ride.dist / ride.moving * 3.6) : 0,
    leanL: Math.round(ride.leanL), leanR: Math.round(ride.leanR), curves: ride.curves, pts: ride.pts, cash: Math.round(km * 100) * 10 };
  Object.assign(rec, { pass: ride.pass, weather: ride.weather, from: ride.from, to: '', photos: ride.photos, rating: 0, note: '' });
  const before = store.get('log', []);
  rec.records = findRecords(rec, before);
  const xp0 = xpTotal();
  const log = [rec, ...before]; store.set('log', log.slice(0, 300));
  const last = ride.last; ride = null; document.body.classList.remove('moving', 'stopped');
  const newT = checkTrophies(rec);
  rec.rankUp = rankOf(xpTotal()).name !== rankOf(xp0).name ? rankOf(xpTotal()).name : '';
  saveRec(rec); updateRank();
  showDone(rec, newT);
  if (last) placeName(last).then(n => { rec.to = n; saveRec(rec); $('dPlace').textContent = placeLine(rec); });
}

function title(rec) {
  const h = new Date(rec.date).getHours();
  const when = h < 6 ? 'NOTTURNA' : h < 9 ? 'ALL\'ALBA' : h < 13 ? 'DEL MATTINO' : h < 18 ? 'DEL POMERIGGIO' : h < 21 ? 'AL TRAMONTO' : 'NOTTURNA';
  return `CORSA ${when} · ${new Date(rec.date).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()}`;
}
let curRec = null;
function placeLine(r) {
  const parts = [];
  if (r.from) parts.push(r.to && r.to !== r.from ? `${r.from} → ${r.to}` : r.from);
  if (r.weather) parts.push(`${r.weather.icon} ${r.weather.t}°`);
  if (r.pass) parts.push('♥ con Cristiana');
  return parts.join(' · ');
}
function showDone(rec, newT = []) {
  curRec = rec;
  $('cash').textContent = '+$' + rec.cash.toLocaleString('it-IT');
  $('dTitle').textContent = title(rec);
  $('dPlace').textContent = placeLine(rec);
  $('records').innerHTML = (rec.records || []).map(r => `<span>★ NUOVO RECORD · ${r}</span>`).join('');
  $('dStats').innerHTML = [
    ['KM', rec.km.toFixed(1)], ['TEMPO', fmtT(rec.time)], ['MEDIA', rec.avg + ' km/h'], ['MAX', rec.vmax + ' km/h'],
    ['PIEGA SX', rec.leanL + '°'], ['PIEGA DX', rec.leanR + '°'], ['CURVE', rec.curves], ['IN MOVIMENTO', fmtT(rec.moving)]
  ].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join('');
  $('rankUp').textContent = rec.rankUp ? `▲ NUOVO LIVELLO: ${rec.rankUp.toUpperCase()}` : '';
  $('newTrophies').innerHTML = newT.map(t => `<div>🏆 TROFEO SBLOCCATO · ${t.n}</div>`).join('');
  $('note').value = rec.note || ''; paintRate(rec.rating || 0);
  $('photos').innerHTML = '';
  photosOf(rec.id).then(ph => { $('photos').innerHTML = ph.map(p => `<img src="${p.data}">`).join(''); });
  show('done'); replay($('doneTrace'), rec); if (newT.length || !rec.viewed) fanfare();
  rec.viewed = true; saveRec(rec);
}
/* ── TROFEI ────────────────────────────────────────────── */
const TROPHIES = [
  { id: 'primo', n: 'Primo giro', d: 'Completa il primo giro', ok: (r, L) => L.length >= 1 },
  { id: 'dieci', n: 'Abitudine', d: '10 giri registrati', ok: (r, L) => L.length >= 10 },
  { id: 'cento', n: 'Centurione', d: '100 km in un solo giro', ok: r => r.km >= 100 },
  { id: 'giorno200', n: 'Giornata lunga', d: '200 km nello stesso giorno', ok: (r, L) => L.filter(x => new Date(x.date).toDateString() === new Date(r.date).toDateString()).reduce((s, x) => s + x.km, 0) >= 200 },
  { id: 'mille', n: 'Mille miglia', d: '1000 km totali', ok: (r, L) => L.reduce((s, x) => s + x.km, 0) >= 1000 },
  { id: 'alba', n: 'Alba su Ocean Drive', d: 'Parti tra le 5 e le 7', ok: r => { const h = new Date(r.date).getHours(); return h >= 5 && h < 7; } },
  { id: 'notte', n: 'Corsa notturna', d: 'Parti dopo le 22', ok: r => new Date(r.date).getHours() >= 22 },
  { id: 'curve', n: 'Collezionista di curve', d: '50 curve in un giro', ok: r => r.curves >= 50 },
  { id: 'weekend', n: 'Weekend rider', d: 'Un giro sabato e uno domenica', ok: (r, L) => { const d = new Date(r.date); if (d.getDay() !== 0) return false; const sat = new Date(d); sat.setDate(d.getDate() - 1); return L.some(x => new Date(x.date).toDateString() === sat.toDateString()); } },
  { id: 'milionario', n: 'Milionario', d: '$1.000.000 guadagnati', ok: (r, L) => L.reduce((s, x) => s + x.cash, 0) >= 1000000 },
  { id: 'coppia', n: 'Coppia di Ocean Drive', d: 'Un giro con Cristiana', ok: r => r.pass },
  { id: 'inseparabili', n: 'Inseparabili', d: '10 giri con Cristiana', ok: (r, L) => L.filter(x => x.pass).length >= 10 },
  { id: 'pioggia', n: 'Sotto la pioggia', d: 'Parti mentre piove', ok: r => r.weather?.rain },
  { id: 'freddo', n: 'Mani di ghiaccio', d: 'Parti con meno di 5°', ok: r => r.weather && r.weather.t < 5 },
  { id: 'caldo', n: 'Estate a Miami', d: 'Parti con più di 30°', ok: r => r.weather && r.weather.t > 30 },
  { id: 'foto', n: 'Fotografo di scena', d: '3 scatti in un giro', ok: r => r.photos >= 3 },
  { id: 'record', n: 'Superati i limiti', d: 'Batti un tuo record', ok: r => (r.records || []).length > 0 },
];
function checkTrophies(rec) {
  const L = store.get('log', []), got = store.get('trophies', {}), fresh = [];
  TROPHIES.forEach(t => { if (!got[t.id] && t.ok(rec, L)) { got[t.id] = Date.now(); fresh.push(t); } });
  store.set('trophies', got); return fresh;
}
function showTrophies() {
  const got = store.get('trophies', {});
  $('trophyList').innerHTML = `<div class="item"><span>Sbloccati</span><b>${Object.keys(got).length}/${TROPHIES.length}</b></div>` +
    TROPHIES.map(t => `<div class="item tro ${got[t.id] ? 'ok' : ''}"><span>${got[t.id] ? '🏆' : '🔒'} ${t.n}<br><small>${t.d}</small></span>` +
      `<small>${got[t.id] ? new Date(got[t.id]).toLocaleDateString('it-IT') : ''}</small></div>`).join('');
  show('trophy');
}

/* ── STORICO ───────────────────────────────────────────── */
function showLog() {
  const L = store.get('log', []);
  $('logList').innerHTML = L.length ? L.map((r, i) => `<div class="item" data-i="${i}"><span>${new Date(r.date).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })} · ` +
    `${new Date(r.date).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}<br><small>${fmtT(r.time)} · piega ${Math.max(r.leanL, r.leanR)}°</small></span><b>${r.km.toFixed(1)} km</b></div>`).join('')
    : '<div class="item"><span>Ancora nessun giro</span></div>';
  $('logList').querySelectorAll('[data-i]').forEach(e => e.onclick = () => showDone(L[+e.dataset.i]));
  show('log');
}
function exportLog() {
  const blob = new Blob([JSON.stringify({ app: 'VICE RIDE', exported: new Date().toISOString(), rides: store.get('log', []), trophies: store.get('trophies', {}) })], { type: 'application/json' });
  const f = new File([blob], `vice-ride-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
  if (navigator.canShare?.({ files: [f] })) navigator.share({ files: [f], title: 'VICE RIDE' }).catch(() => {});
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = f.name; a.click(); }
}

/* ── DOV'È LA MOTO ─────────────────────────────────────── */
let parkWatch = null, me = null, heading = 0;
function drawRadar() {
  const c = $('radar'), x = c.getContext('2d'), W = c.width, cx = W / 2, R = W / 2 - 20, p = store.get('park', null);
  x.clearRect(0, 0, W, W);
  x.fillStyle = 'rgba(26,16,51,.85)'; x.beginPath(); x.arc(cx, cx, R, 0, 7); x.fill();
  x.strokeStyle = 'rgba(45,226,230,.5)'; x.lineWidth = 2;
  [1, .66, .33].forEach(f => { x.beginPath(); x.arc(cx, cx, R * f, 0, 7); x.stroke(); });
  x.beginPath(); x.moveTo(cx - R, cx); x.lineTo(cx + R, cx); x.moveTo(cx, cx - R); x.lineTo(cx, cx + R); x.stroke();
  // io al centro
  x.fillStyle = '#fff'; x.beginPath(); x.moveTo(cx, cx - 16); x.lineTo(cx + 11, cx + 12); x.lineTo(cx, cx + 6); x.lineTo(cx - 11, cx + 12); x.closePath(); x.fill();
  if (!p) { $('pInfo').textContent = 'Nessun parcheggio salvato: finisci un giro o salvalo qui.'; return; }
  if (!me) { $('pInfo').textContent = 'Cerco la tua posizione…'; return; }
  const d = hav(me, p), b = (bearing(me, p) - heading) * D2R, rr = Math.min(R - 24, 30 + Math.log10(Math.max(d, 1)) * (R - 54) / 4);
  const px = cx + Math.sin(b) * rr, py = cx - Math.cos(b) * rr;
  x.shadowColor = '#ff5fa2'; x.shadowBlur = 20; x.fillStyle = '#ff5fa2'; x.beginPath(); x.arc(px, py, 14, 0, 7); x.fill(); x.shadowBlur = 0;
  x.fillStyle = '#1a1033'; x.font = 'italic 900 16px Kanit'; x.textAlign = 'center'; x.fillText('M', px, py + 6);
  const ago = Math.round((Date.now() - p.t) / 60000);
  $('pInfo').innerHTML = `<b style="color:var(--s);font-size:30px">${d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(1) + ' km'}</b><br>` +
    `parcheggiata ${ago < 60 ? ago + ' min fa' : ago < 1440 ? Math.round(ago / 60) + ' ore fa' : new Date(p.t).toLocaleDateString('it-IT')}`;
}
function openPark() {
  show('park'); drawRadar();
  parkWatch = navigator.geolocation.watchPosition(p => { me = { lat: p.coords.latitude, lon: p.coords.longitude }; drawRadar(); }, () => {}, { enableHighAccuracy: true });
  window.addEventListener('deviceorientation', onHeading);
  if (typeof DeviceOrientationEvent?.requestPermission === 'function') DeviceOrientationEvent.requestPermission().catch(() => {});
}
function onHeading(e) { if (e.webkitCompassHeading != null) { heading = e.webkitCompassHeading; drawRadar(); } }
function closePark() { if (parkWatch != null) navigator.geolocation.clearWatch(parkWatch); parkWatch = null; window.removeEventListener('deviceorientation', onHeading); }

/* ── COLLEGAMENTI ──────────────────────────────────────── */
$('btnStart').onclick = startRide;
$('btnPark').onclick = () => { blip(); openPark(); };
$('btnLog').onclick = () => { blip(); showLog(); };
$('btnTrophy').onclick = () => { blip(); showTrophies(); };
$('btnExport').onclick = exportLog;
$('btnDoneOk').onclick = () => { updateRank(); show('menu'); };
$('btnSavePark').onclick = () => navigator.geolocation.getCurrentPosition(p => {
  store.set('park', { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now() }); blip(); toast('📍 Parcheggio salvato'); drawRadar();
}, () => toast('GPS non disponibile'), { enableHighAccuracy: true });
$('btnMaps').onclick = () => { const p = store.get('park', null); if (p) location.href = `https://maps.apple.com/?daddr=${p.lat},${p.lon}&dirflg=w`; };
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { closePark(); show('menu'); });
$('radioSel').value = store.get('radio', '');
/* radio: si ascolta subito dal menu (anche durante la navigazione), non solo a giro avviato */
function radioPlay(url) {
  const r = $('radio'); r.dataset.url = url; r.src = url;
  r.play().then(paintRadio).catch(() => { toast('Radio: tocca ▶ per avviare'); paintRadio(); });
  paintRadio();
}
function radioStop() { const r = $('radio'); r.pause(); r.removeAttribute('src'); r.dataset.url = ''; r.load(); paintRadio(); }
function paintRadio() {
  const r = $('radio'), url = $('radioSel').value, on = !!r.dataset.url && !r.paused;
  $('radioPlay').textContent = on ? '⏸' : '▶'; $('radioPlay').classList.toggle('on', on);
  $('radioPlay').style.visibility = url ? '' : 'hidden';
}
$('radio').addEventListener('error', () => { if ($('radio').dataset.url) { toast('📻 Stazione non raggiungibile ora: provane un\'altra', 3500); $('radio').dataset.url = ''; paintRadio(); } });
['playing', 'pause'].forEach(ev => $('radio').addEventListener(ev, paintRadio));
$('radioSel').onchange = e => {
  const url = e.target.value; store.set('radio', url); blip();
  if (!url) radioStop();
  else if (url === 'spotify') { radioStop(); if (typeof spotStart === 'function') spotStart(); }
  else radioPlay(url);
};
$('radioPlay').onclick = () => {
  const url = $('radioSel').value, r = $('radio');
  if (url === 'spotify') { if (typeof spCmd === 'function') spCmd('toggle'); return; }
  if (!url) return;
  if (!r.paused && r.dataset.url) r.pause(); else radioPlay(url);
};
paintRadio();

// fine giro: tenere premuto 1,5 s (niente tocchi accidentali)
let holdT = null, holdStart = 0;
const holdBar = $('holdBar');
function holdLoop() { const f = Math.min(1, (Date.now() - holdStart) / 1500); holdBar.style.width = f * 100 + '%'; if (f >= 1) { holdEnd(); stopRide(); } else holdT = requestAnimationFrame(holdLoop); }
function holdEnd() { cancelAnimationFrame(holdT); holdBar.style.width = '0'; }
['touchstart', 'mousedown'].forEach(ev => $('btnStop').addEventListener(ev, e => { e.preventDefault(); holdStart = Date.now(); holdLoop(); }));
['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach(ev => $('btnStop').addEventListener(ev, holdEnd));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ══ v2: GIRI MEMORABILI ═════════════════════════════════ */

/* luoghi (OpenStreetMap) e meteo (Open-Meteo) */
async function placeName(p) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=12&accept-language=it&lat=${p.lat}&lon=${p.lon}`);
    const j = await r.json(), a = j.address || {};
    return a.city || a.town || a.village || a.municipality || a.county || '';
  } catch { return ''; }
}
async function weatherAt(p) {
  try {
    const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m,weather_code,is_day`)).json();
    const c = j.current.weather_code, d = j.current.is_day;
    const icon = c === 0 ? (d ? '☀️' : '🌙') : c <= 2 ? (d ? '🌤' : '☁️') : c === 3 ? '☁️' : c <= 48 ? '🌫' : c <= 67 ? '🌧' : c <= 77 ? '❄️' : c <= 82 ? '🌦' : '⛈';
    return { t: Math.round(j.current.temperature_2m), code: c, icon, rain: (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95 };
  } catch { return null; }
}
function setTitle() {
  if (!ride) return;
  const h = new Date(ride.start).getHours();
  const when = h < 6 ? 'NOTTURNA' : h < 9 ? "ALL'ALBA" : h < 13 ? 'DEL MATTINO' : h < 18 ? 'DEL POMERIGGIO' : h < 21 ? 'AL TRAMONTO' : 'NOTTURNA';
  const bits = [`MISSIONE · CORSA ${when}`];
  if (ride.from) bits.push(ride.from.toUpperCase());
  if (ride.weather) bits.push(`${ride.weather.icon} ${ride.weather.t}°`);
  if (ride.pass) bits.push('♥ CRISTIANA');
  $('rTitle').textContent = bits.join(' · ');
}

/* passeggero */
function paintPass() { $('btnPass').classList.toggle('on', store.get('pass', false)); }
$('btnPass').onclick = () => { store.set('pass', !store.get('pass', false)); paintPass(); blip(); toast(store.get('pass') ? '♥ Si parte in due' : 'Giro in solitaria'); };
paintPass();

/* salvataggio di un giro già in archivio */
function saveRec(rec) { const L = store.get('log', []); const i = L.findIndex(x => x.id === rec.id); if (i >= 0) { L[i] = rec; store.set('log', L); } }

/* record personali */
function findRecords(r, L) {
  if (!L.length) return [];
  const mx = k => Math.max(...L.map(x => x[k] || 0)), out = [];
  if (r.km > mx('km')) out.push('GIRO PIÙ LUNGO');
  if (r.moving > mx('moving')) out.push('PIÙ TEMPO IN SELLA');
  if (Math.max(r.leanL, r.leanR) > Math.max(mx('leanL'), mx('leanR'))) out.push('PIEGA MASSIMA');
  if (r.curves > mx('curves')) out.push('PIÙ CURVE');
  return out;
}

/* livello del pilota */
const RANKS = [[0, 'Novellino'], [1500, 'Corriere del lungomare'], [4000, 'Pilota di quartiere'], [9000, 'Re di Ocean Drive'], [18000, 'Leggenda di Miami'], [35000, 'Mito del 1986']];
function xpTotal() {
  const L = store.get('log', []);
  return Math.round(L.reduce((s, r) => s + r.km * 10 + (r.curves || 0) * 3 + (r.pass ? 50 : 0), 0) + Object.keys(store.get('trophies', {})).length * 250);
}
function rankOf(xp) {
  let i = 0; RANKS.forEach((r, k) => { if (xp >= r[0]) i = k; });
  const next = RANKS[i + 1]; return { name: RANKS[i][1], f: next ? (xp - RANKS[i][0]) / (next[0] - RANKS[i][0]) : 1, next };
}
function updateRank() { const r = rankOf(xpTotal()); $('rankName').textContent = r.name; $('rankBar').style.width = Math.round(r.f * 100) + '%'; }
updateRank();

/* voto e nota */
function paintRate(n) { $('rate').textContent = '★'.repeat(n) + '☆'.repeat(5 - n); }
$('rate').onclick = e => { if (!curRec) return; const r = e.currentTarget.getBoundingClientRect(); const n = Math.min(5, Math.max(1, Math.ceil((e.clientX - r.left) / r.width * 5)));
  curRec.rating = n; paintRate(n); saveRec(curRec); blip(); };
$('note').onchange = () => { if (curRec) { curRec.note = $('note').value.trim(); saveRec(curRec); } };

/* foto durante le soste (salvate solo sul telefono) */
let dbp = null;
function db() {
  return dbp = dbp || new Promise((ok, ko) => { const r = indexedDB.open('viceride', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
}
async function addPhoto(rideId, data, pos) {
  const d = await db(); return new Promise(ok => { const t = d.transaction('photos', 'readwrite');
    t.objectStore('photos').put({ id: rideId + '-' + Date.now(), ride: rideId, data, pos, t: Date.now() }); t.oncomplete = ok; });
}
async function photosOf(rideId) {
  try { const d = await db(); return await new Promise(ok => { const out = []; const c = d.transaction('photos').objectStore('photos').openCursor();
    c.onsuccess = e => { const k = e.target.result; if (!k) return ok(out); if (k.value.ride === rideId) out.push(k.value); k.continue(); }; }); } catch { return []; }
}
$('btnPhoto').onclick = () => $('photoIn').click();
$('photoIn').onchange = async e => {
  const f = e.target.files[0]; if (!f || !ride) return;
  const img = await createImageBitmap(f), k = Math.min(1, 1080 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  await addPhoto(ride.start, c.toDataURL('image/jpeg', 0.82), ride.last ? [ride.last.lat, ride.last.lon] : null);
  ride.photos++; e.target.value = ''; blip(); toast('📸 Scatto di scena salvato');
};

/* mappa al neon (tile CARTO scure + tinta synthwave) */
function proj(lat, lon, z) {
  const n = 256 * 2 ** z, s = Math.sin(lat * D2R);
  return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}
function loadImg(src) { return new Promise(ok => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; }); }
async function neonMap(pts, W, H, m = 50) {
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  pts.forEach(p => { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); });
  let z = 16;
  for (; z > 3; z--) { const a = proj(la1, lo0, z), b = proj(la0, lo1, z); if (b[0] - a[0] < W - 2 * m && b[1] - a[1] < H - 2 * m) break; }
  const c0 = proj((la0 + la1) / 2, (lo0 + lo1) / 2, z), ox = c0[0] - W / 2, oy = c0[1] - H / 2;
  const P = p => { const q = proj(p[0], p[1], z); return [q[0] - ox, q[1] - oy]; };
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
  x.fillStyle = '#140b2a'; x.fillRect(0, 0, W, H);
  const tx0 = Math.floor(ox / 256), ty0 = Math.floor(oy / 256), tx1 = Math.floor((ox + W) / 256), ty1 = Math.floor((oy + H) / 256), jobs = [];
  for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
    const sd = 'abcd'[(tx + ty) & 3];
    jobs.push(loadImg(`https://${sd}.basemaps.cartocdn.com/dark_all/${z}/${tx}/${ty}@2x.png`).then(im => { if (im) x.drawImage(im, tx * 256 - ox, ty * 256 - oy, 256, 256); }));
  }
  await Promise.all(jobs);
  x.globalCompositeOperation = 'multiply'; x.fillStyle = '#8a5cff'; x.fillRect(0, 0, W, H);
  x.globalCompositeOperation = 'screen'; x.fillStyle = 'rgba(255,95,162,.12)'; x.fillRect(0, 0, W, H);
  x.globalCompositeOperation = 'source-over';
  const g = x.createRadialGradient(W / 2, H / 2, H * .3, W / 2, H / 2, H * .9); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(10,4,24,.75)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  return { img: cv, P };
}
function routeColor(v) { const f = Math.min(1, (v || 0) / 130); return `rgb(${Math.round(45 + 210 * f)},${Math.round(226 - 131 * f)},${Math.round(230 - 68 * f)})`; }
function drawRoute(x, pts, P, upto = pts.length, scale = 1) {
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const [lw, al] of [[16 * scale, .22], [6 * scale, 1]]) {
    x.globalAlpha = al;
    for (let i = 1; i < upto; i++) { x.strokeStyle = routeColor(pts[i][2]); x.lineWidth = lw; x.beginPath(); x.moveTo(...P(pts[i - 1])); x.lineTo(...P(pts[i])); x.stroke(); }
  }
  x.globalAlpha = 1;
}
function marker(x, p, col, txt, scale = 1) {
  x.shadowColor = col; x.shadowBlur = 18 * scale; x.fillStyle = col; x.beginPath(); x.arc(p[0], p[1], 11 * scale, 0, 7); x.fill(); x.shadowBlur = 0;
  if (txt) { x.font = `italic 800 ${20 * scale}px Kanit`; x.fillStyle = '#fff'; x.strokeStyle = '#1a1033'; x.lineWidth = 5 * scale; x.textAlign = 'center';
    x.strokeText(txt, p[0], p[1] - 18 * scale); x.fillText(txt, p[0], p[1] - 18 * scale); }
}
let replayId = 0;
async function replay(c, rec) {
  const id = ++replayId, x = c.getContext('2d'), pts = rec.pts || [];
  if (pts.length < 2) { drawTrace(c, pts); return; }
  const { img, P } = await neonMap(pts, c.width, c.height);
  if (id !== replayId) return;
  let bi = 0; pts.forEach((p, i) => { if (Math.abs(p[3] || 0) > Math.abs(pts[bi][3] || 0)) bi = i; });
  const t0 = performance.now(), D = 4500;
  (function frame(now) {
    if (id !== replayId) return;
    const f = Math.min(1, (now - t0) / D), n = Math.max(2, Math.round(f * pts.length));
    x.drawImage(img, 0, 0); drawRoute(x, pts, P, n);
    marker(x, P(pts[0]), '#6bf28c', 'VIA');
    if (f >= 1) { if (Math.abs(pts[bi][3] || 0) > 10) marker(x, P(pts[bi]), '#ffd166', `${Math.abs(pts[bi][3])}°`); marker(x, P(pts[pts.length - 1]), '#ff5fa2', 'ARRIVO'); return; }
    const h = P(pts[n - 1]); x.fillStyle = '#fff'; x.shadowColor = '#ff5fa2'; x.shadowBlur = 22; x.beginPath(); x.arc(h[0], h[1], 9, 0, 7); x.fill(); x.shadowBlur = 0;
    requestAnimationFrame(frame);
  })(t0);
}

/* cartolina 9:16 da condividere (Foto, Instagram, WhatsApp) */
async function poster(rec) {
  const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  await document.fonts.ready;
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1a1033'); bg.addColorStop(.42, '#5b2a8c'); bg.addColorStop(.6, '#ff5fa2'); bg.addColorStop(.6001, '#1a1033'); bg.addColorStop(1, '#120a26');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  // sole a strisce
  const sx = W / 2, sy = 1020, R = 330; const sg = x.createLinearGradient(0, sy - R, 0, sy + R); sg.addColorStop(0, '#ffd166'); sg.addColorStop(1, '#ff5fa2');
  x.save(); x.beginPath(); x.arc(sx, sy, R, Math.PI, 0); x.clip(); x.fillStyle = sg; x.fillRect(sx - R, sy - R, 2 * R, R);
  x.fillStyle = '#5b2a8c'; for (let k = 0; k < 6; k++) x.fillRect(sx - R, sy - 150 + k * 28, 2 * R, 6 + k * 2); x.restore();
  // griglia
  x.strokeStyle = 'rgba(45,226,230,.55)'; x.lineWidth = 3;
  for (let i = -12; i <= 12; i++) { x.beginPath(); x.moveTo(W / 2 + i * 30, 1152); x.lineTo(W / 2 + i * 260, H); x.stroke(); }
  for (let y = 1152, st = 14; y < H; st *= 1.32, y += st) { x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); }
  // titolo
  x.textAlign = 'center';
  x.font = 'italic 900 150px Kanit'; const tg = x.createLinearGradient(0, 70, 0, 240); tg.addColorStop(0, '#fff'); tg.addColorStop(.5, '#ff5fa2'); tg.addColorStop(1, '#8b5cf6');
  x.fillStyle = '#1a1033'; x.fillText('VICE', W / 2 - 80 + 6, 226); x.fillStyle = tg; x.fillText('VICE', W / 2 - 80, 220);
  x.font = '80px Monoton'; x.fillStyle = '#2de2e6'; x.shadowColor = '#2de2e6'; x.shadowBlur = 25; x.fillText('RIDE', W / 2 + 235, 220); x.shadowBlur = 0;
  x.font = 'italic 900 86px Kanit'; x.lineWidth = 10; x.strokeStyle = '#1a1033'; x.fillStyle = '#ffd166';
  x.strokeText('MISSIONE COMPIUTA', W / 2, 345); x.fillText('MISSIONE COMPIUTA', W / 2, 345);
  x.font = 'italic 800 38px Kanit'; x.fillStyle = '#fff'; x.fillText(title(rec), W / 2, 405, W - 80);
  x.font = 'italic 600 34px Kanit'; x.fillStyle = '#2de2e6'; x.fillText(placeLine(rec), W / 2, 455, W - 80);
  // mappa
  const MW = 960, MH = 600, mx = 60, my = 500;
  if ((rec.pts || []).length > 1) {
    const { img, P } = await neonMap(rec.pts, MW, MH, 60);
    const mc = document.createElement('canvas'); mc.width = MW; mc.height = MH; const mxx = mc.getContext('2d'); mxx.drawImage(img, 0, 0); drawRoute(mxx, rec.pts, P, rec.pts.length, 1.2);
    marker(mxx, P(rec.pts[0]), '#6bf28c', 'VIA', 1.2); marker(mxx, P(rec.pts[rec.pts.length - 1]), '#ff5fa2', 'ARRIVO', 1.2);
    x.save(); x.beginPath(); x.roundRect(mx, my, MW, MH, 36); x.clip(); x.drawImage(mc, mx, my); x.restore();
  }
  x.strokeStyle = '#ff5fa2'; x.lineWidth = 5; x.beginPath(); x.roundRect(mx, my, MW, MH, 36); x.stroke();
  x.font = 'italic 600 20px Kanit'; x.fillStyle = 'rgba(255,255,255,.6)'; x.textAlign = 'right'; x.fillText('© OpenStreetMap · © CARTO', mx + MW - 20, my + MH - 16);
  // statistiche
  const st = [['KM', rec.km.toFixed(1)], ['TEMPO', fmtT(rec.moving || rec.time)], ['MEDIA', rec.avg + ''], ['PIEGA', Math.max(rec.leanL, rec.leanR) + '°'], ['CURVE', rec.curves + ''], ['GUADAGNO', '$' + rec.cash.toLocaleString('it-IT')]];
  st.forEach(([k, v], i) => { const cx = 60 + (i % 3) * 330, cy = 1150 + Math.floor(i / 3) * 190;
    x.fillStyle = 'rgba(26,16,51,.82)'; x.beginPath(); x.roundRect(cx, cy, 300, 160, 28); x.fill(); x.strokeStyle = 'rgba(255,255,255,.25)'; x.lineWidth = 2; x.stroke();
    x.textAlign = 'center'; x.font = 'italic 700 26px Kanit'; x.fillStyle = '#2de2e6'; x.fillText(k, cx + 150, cy + 48);
    x.font = 'italic 900 64px Kanit'; x.fillStyle = k === 'GUADAGNO' ? '#6bf28c' : '#ffd166'; x.fillText(v, cx + 150, cy + 122, 270); });
  // record, voto, nota
  let y = 1560; x.textAlign = 'center';
  if ((rec.records || []).length) { x.font = 'italic 800 34px Kanit'; x.fillStyle = '#ff5fa2'; x.fillText('★ NUOVO RECORD · ' + rec.records.join(' · '), W / 2, y, W - 80); y += 56; }
  if (rec.rating) { x.font = '48px sans-serif'; x.fillStyle = '#ffd166'; x.fillText('★'.repeat(rec.rating) + '☆'.repeat(5 - rec.rating), W / 2, y); y += 60; }
  if (rec.note) { x.font = 'italic 600 38px Kanit'; x.fillStyle = '#fff'; x.fillText('“' + rec.note + '”', W / 2, y, W - 100); y += 56; }
  // foto (fino a 3)
  const ph = (await photosOf(rec.id)).slice(0, 3);
  if (ph.length) { const imgs = await Promise.all(ph.map(p => loadImg(p.data))); const S = 150, gx = W / 2 - (imgs.length * (S + 20) - 20) / 2;
    imgs.forEach((im, i) => { if (!im) return; const k = Math.max(S / im.width, S / im.height), w = im.width * k, h = im.height * k;
      x.save(); x.beginPath(); x.roundRect(gx + i * (S + 20), y - 10, S, S, 20); x.clip(); x.drawImage(im, gx + i * (S + 20) + (S - w) / 2, y - 10 + (S - h) / 2, w, h); x.restore(); }); }
  x.font = 'italic 700 26px Kanit'; x.fillStyle = 'rgba(255,255,255,.7)'; x.textAlign = 'center';
  x.fillText(`KAWASAKI NINJA 1000SX · ${rankOf(xpTotal()).name.toUpperCase()}`, W / 2, H - 50);
  return new Promise(ok => c.toBlob(ok, 'image/png'));
}
$('btnPoster').onclick = async () => {
  if (!curRec) return; toast('🖼 Preparo la cartolina…', 4000);
  try {
    const blob = await poster(curRec), f = new File([blob], `vice-ride-${new Date(curRec.date).toISOString().slice(0, 10)}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: 'VICE RIDE' });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = f.name; a.click(); }
  } catch (e) { if (e?.name !== 'AbortError') toast('Cartolina non riuscita: ' + (e?.message || e)); }
};

/* ══ v3: IN DUE — interfono, Spotify, co-pilota ═══════════ */

/* voce in cuffia (sintesi vocale del telefono → esce dall'interfono Bluetooth) */
function speak(t) {
  try {
    const u = new SpeechSynthesisUtterance(t); u.lang = 'it-IT'; u.rate = 1.02; u.pitch = 1;
    const v = speechSynthesis.getVoices().find(v => v.lang.startsWith('it')); if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch {}
}

/* interfono: guida per marca */
const ICOM = {
  hjcmoman: [
    'Collega il tuo <b>HJC SMART</b> al tuo iPhone e il <b>Moman H2 Pro</b> di Cristiana al <b>suo</b> iPhone.',
    '<b>Voce tra voi due:</b> sono marche diverse, quindi si usa l\'<b>interfono universale</b> dell\'HJC. Sull\'HJC avvia l\'<b>accoppiamento Universal Intercom</b> (dal menu di configurazione o dall\'app <b>SMART HJC BT</b>), e metti il Moman in <b>modalità accoppiamento telefono</b>: l\'HJC lo vede come una cuffia Bluetooth.',
    '<b>Musica:</b> tra marche diverse la condivisione di solito non funziona. Ognuno ascolta dal <b>proprio telefono</b> la stessa cosa: la <b>radio VICE</b> (tu dal cruscotto, Cristiana dalla pagina co-pilota con <b>Ascolta la stessa radio</b>) oppure una <b>Jam di Spotify</b> a distanza.',
    'Mentre parlate in interfono la musica può abbassarsi o fermarsi: dipende da cosa supportano i due interfoni.',
    'Premi <b>Prova voce in cuffia</b> qui sotto: gli annunci di VICE RIDE e i messaggi di Cristiana arrivano nel <b>tuo</b> HJC.'],
  sena: [
    'Accoppia <b>i due interfoni tra loro</b> (intercom) e collega <b>il tuo iPhone</b> al tuo interfono.',
    'Nell\'app <b>Sena Motorcycles</b> attiva <b>Audio Multitasking</b>, se il vostro modello lo ha (es. 50S, 50R, 30K): musica e voce insieme.',
    'Avvia la musica (radio VICE o Spotify). Durante la conversazione in interfono, su molti modelli tieni premuto il <b>tasto centrale 1 secondo</b> (doppio beep) per <b>condividere la musica</b> con Cristiana.',
    'Decidete prima chi controlla la musica: la condivisione parte da <b>un solo telefono</b> alla volta.',
    'Premi <b>Prova voce in cuffia</b> qui sotto: se la senti, i messaggi di Cristiana e gli annunci di VICE RIDE arriveranno in cuffia.'],
  cardo: [
    'Accoppia <b>i due Cardo tra loro</b> e collega <b>il tuo iPhone</b> al tuo interfono.',
    'Nell\'app <b>Cardo Connect</b> cerca <b>Condivisione musica</b> (Music Sharing) e l\'<b>audio in parallelo</b> per parlare mentre suona la musica: le opzioni dipendono dal modello.',
    'Avvia la musica (radio VICE o Spotify) dal tuo iPhone e attiva la condivisione verso Cristiana.',
    'Premi <b>Prova voce in cuffia</b> qui sotto per verificare che gli annunci arrivino.'],
  altro: [
    'Accoppia i due interfoni tra loro e collega il tuo iPhone al tuo.',
    'Nel manuale o nell\'app del tuo interfono cerca <b>Music Sharing / Condivisione musica</b> e <b>Audio Multitasking / audio in parallelo</b>.',
    'Avvia la musica dal tuo iPhone e attiva la condivisione.',
    'Premi <b>Prova voce in cuffia</b> per verificare.']
};
function paintIcom() { const b = store.get('icom', 'hjcmoman'); $('icomBrand').value = b; $('icomSteps').innerHTML = ICOM[b].map(s => `<li>${s}</li>`).join(''); }
$('icomBrand').onchange = e => { store.set('icom', e.target.value); paintIcom(); };
$('btnIcom').onclick = () => { blip(); paintIcom(); show('icom'); };
$('btnVoiceTest').onclick = () => speak(store.get('pass', false) ? 'Interfono VICE collegato. Buon giro, Francesco e Cristiana.' : 'Interfono VICE collegato. Buon giro, Francesco.');

/* Spotify */
$('btnSpot').onclick = () => { blip(); show('spot'); };
const openSpotify = () => { location.href = 'spotify:'; setTimeout(() => { if (!document.hidden) location.href = 'https://open.spotify.com/'; }, 1200); };
$('btnOpenSpot').onclick = openSpotify;

/* co-pilota: canale segreto su ntfy.sh */
const NTFY = 'https://ntfy.sh/';
function coId() { let id = store.get('coId', ''); if (!id) { id = 'viceride-' + crypto.getRandomValues(new Uint32Array(3)).join('').slice(0, 20); store.set('coId', id); } return id; }
const coLink = () => `${location.origin}${location.pathname}?copilota=${coId()}`;
$('btnCo').onclick = () => { blip(); $('navApp').value = store.get('navApp', 'google'); show('coSetup'); };
$('navApp').onchange = e => store.set('navApp', e.target.value);
$('btnCoShare').onclick = async () => {
  const text = '♥ Fammi da co-pilota su VICE RIDE: apri il link e mandami la destinazione mentre guido.';
  try { if (navigator.share) await navigator.share({ title: 'VICE RIDE · Co-pilota', text, url: coLink() }); else { await navigator.clipboard.writeText(coLink()); toast('Link copiato'); } } catch {}
};
$('btnCoNew').onclick = () => { store.set('coId', ''); coId(); listenCo(); toast('Nuovo codice: rimanda il link a Cristiana'); };

function navUrl(dest) {
  const q = encodeURIComponent(dest);
  return store.get('navApp', 'google') === 'apple' ? `https://maps.apple.com/?daddr=${q}&dirflg=d`
    : `comgooglemaps://?daddr=${q}&directionsmode=driving`;
}
function openNav(dest) {
  const app = store.get('navApp', 'google');
  location.href = navUrl(dest);
  if (app === 'google') setTimeout(() => { if (!document.hidden) location.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`; }, 1200);
}

/* telefono di Francesco: ascolta i messaggi di Cristiana */
let coES = null, coDestNow = '';
function listenCo() {
  try { coES?.close(); } catch {}
  coES = new EventSource(NTFY + coId() + '/sse');
  coES.onopen = () => { $('coState').textContent = 'in ascolto ♥'; };
  coES.onerror = () => { $('coState').textContent = 'riconnessione…'; };
  coES.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.event !== 'message' || !m.message) return;
    let d; try { d = JSON.parse(m.message); } catch { d = { type: 'msg', text: m.message }; }
    if (Date.now() / 1000 - (m.time || 0) > 120) return;          // ignora messaggi vecchi
    if (d.type === 'dest' || d.type === 'stop') {
      bell(1320, 0, .3); bell(1760, .12, .4);
      if (typeof coIncoming === 'function' && coIncoming(d)) return;   // gestito dal navigatore (in tempo reale)
      coDestNow = d.text; $('coDest').textContent = d.text; $('coCard').classList.add('on');
      if (ride) { ride.coDest = d.text; }
    } else if (d.type === 'spot') { if (typeof spotRemote === 'function') spotRemote(d.cmd);
    } else if (d.type === 'radio' || d.type === 'status' || d.type === 'np') { /* messaggi per la co-pilota */
    } else if (d.type === 'msg') {
      bell(1568, 0, .3); toast('♥ ' + d.text, 5000); if (store.get('voiceNav', false)) speak(d.text);
    }
  };
}
$('coGo').onclick = () => { $('coCard').classList.remove('on'); if (coDestNow) openNav(coDestNow); };
$('coX').onclick = () => $('coCard').classList.remove('on');

/* telefono di Cristiana: modalità co-pilota */
const cpParam = new URLSearchParams(location.search).get('copilota');
async function cpSend(obj) {
  try {
    const r = await fetch(NTFY + cpParam, { method: 'POST', body: JSON.stringify(obj) });
    if (!r.ok) throw new Error(r.status);
    $('cpState').textContent = 'inviato ✓'; blip(); return true;
  } catch { $('cpState').textContent = 'non inviato: controlla la rete'; toast('Messaggio non inviato'); return false; }
}
function cpRecent() {
  const R = store.get('cpRecent', []);
  $('cpRecent').innerHTML = R.map(r => `<button>${r.replace(/</g, '&lt;')}</button>`).join('');
  $('cpRecent').querySelectorAll('button').forEach(b => b.onclick = () => { $('cpDest').value = b.textContent; });
}
if (cpParam) {
  show('copilot'); $('cpState').textContent = 'pronta ♥'; cpRecent();
  const QUICK = ['Fermiamoci un attimo ✋', 'Facciamo benzina ⛽', 'Foto qui! 📸', 'Rallenta un po\'', 'Ho fame 🍕', 'Ti amo ♥'];
  $('cpQuick').innerHTML = QUICK.map(q => `<button>${q}</button>`).join('');
  $('cpQuick').querySelectorAll('button').forEach(b => b.onclick = () => cpSend({ type: 'msg', text: b.textContent.replace(/\s*[^\p{L}\p{N}' ]+$/u, '') }).then(ok => ok && toast('♥ ' + b.textContent)));
  $('cpSend').onclick = async () => {
    const d = $('cpDest').value.trim(); if (!d) { toast('Scrivi una destinazione'); return; }
    if (await cpSend({ type: 'dest', text: d })) {
      const R = [d, ...store.get('cpRecent', []).filter(x => x !== d)].slice(0, 6); store.set('cpRecent', R); cpRecent(); toast('📍 Destinazione inviata a Francesco');
    }
  };
  $('cpSpot').onclick = openSpotify;
  let cpRadioUrl = store.get('radio', '') || 'https://stream.nightride.fm/nightride.mp3', cpRadioName = 'FM 86.0 Nightride';
  const cpAudio = $('radio');
  $('cpRadio').onclick = () => {
    if (!cpAudio.paused) { cpAudio.pause(); $('cpRadio').textContent = '📻 Ascolta la stessa radio'; return; }
    cpAudio.src = cpRadioUrl; cpAudio.play().then(() => { $('cpRadio').textContent = '⏸ ' + cpRadioName; }).catch(() => toast('Tocca di nuovo per avviare la radio'));
  };
  // quando Francesco parte con la radio, la co-pilota lo sa
  try {
    const es = new EventSource(NTFY + cpParam + '/sse');
    es.onmessage = e => { try { const m = JSON.parse(e.data); const d = JSON.parse(m.message || '{}');
      if (d.type === 'radio') { cpRadioUrl = d.url; cpRadioName = d.name; $('cpRadio').textContent = (cpAudio.paused ? '📻 Ascolta: ' : '⏸ ') + d.name; toast('📻 Francesco ascolta ' + d.name); bell(1320, 0, .3);
        if (!cpAudio.paused) { cpAudio.src = d.url; cpAudio.play().catch(() => {}); } } } catch {} };
  } catch {}
  $('cpNav').onclick = () => { const d = $('cpDest').value.trim(); if (d) openNav(d); else toast('Scrivi prima la destinazione'); };
} else {
  listenCo();
}
