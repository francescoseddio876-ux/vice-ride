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
  return { start: Date.now(), pts: [], dist: 0, vmax: 0, leanL: 0, leanR: 0, curves: 0, inCurve: false, moving: 0, last: null };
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
  } else ride.pts.push([+pt.lat.toFixed(6), +pt.lon.toFixed(6), 0, 0]);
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
  if (url) { r.src = url; r.play().catch(() => toast('Radio: tocca di nuovo per avviare')); $('radioNow').textContent = '📻 ' + $('radioSel').selectedOptions[0].text; }
  show('ride'); tick = setInterval(hudTick, 250);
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
  const log = store.get('log', []); log.unshift(rec); store.set('log', log.slice(0, 200));
  ride = null; document.body.classList.remove('moving');
  showDone(rec, checkTrophies(rec));
}

function title(rec) {
  const h = new Date(rec.date).getHours();
  const when = h < 6 ? 'NOTTURNA' : h < 9 ? 'ALL\'ALBA' : h < 13 ? 'DEL MATTINO' : h < 18 ? 'DEL POMERIGGIO' : h < 21 ? 'AL TRAMONTO' : 'NOTTURNA';
  return `CORSA ${when} · ${new Date(rec.date).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()}`;
}
function showDone(rec, newT = []) {
  $('cash').textContent = '+$' + rec.cash.toLocaleString('it-IT');
  $('dTitle').textContent = title(rec);
  $('dStats').innerHTML = [
    ['KM', rec.km.toFixed(1)], ['TEMPO', fmtT(rec.time)], ['MEDIA', rec.avg + ' km/h'], ['MAX', rec.vmax + ' km/h'],
    ['PIEGA SX', rec.leanL + '°'], ['PIEGA DX', rec.leanR + '°'], ['CURVE', rec.curves], ['IN MOVIMENTO', fmtT(rec.moving)]
  ].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join('');
  $('newTrophies').innerHTML = newT.map(t => `<div>🏆 TROFEO SBLOCCATO · ${t.n}</div>`).join('');
  show('done'); drawTrace($('doneTrace'), rec.pts); fanfare();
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
$('btnDoneOk').onclick = () => show('menu');
$('btnSavePark').onclick = () => navigator.geolocation.getCurrentPosition(p => {
  store.set('park', { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now() }); blip(); toast('📍 Parcheggio salvato'); drawRadar();
}, () => toast('GPS non disponibile'), { enableHighAccuracy: true });
$('btnMaps').onclick = () => { const p = store.get('park', null); if (p) location.href = `https://maps.apple.com/?daddr=${p.lat},${p.lon}&dirflg=w`; };
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { closePark(); show('menu'); });
$('radioSel').value = store.get('radio', '');
$('radioSel').onchange = e => store.set('radio', e.target.value);

// fine giro: tenere premuto 1,5 s (niente tocchi accidentali)
let holdT = null, holdStart = 0;
const holdBar = $('holdBar');
function holdLoop() { const f = Math.min(1, (Date.now() - holdStart) / 1500); holdBar.style.width = f * 100 + '%'; if (f >= 1) { holdEnd(); stopRide(); } else holdT = requestAnimationFrame(holdLoop); }
function holdEnd() { cancelAnimationFrame(holdT); holdBar.style.width = '0'; }
['touchstart', 'mousedown'].forEach(ev => $('btnStop').addEventListener(ev, e => { e.preventDefault(); holdStart = Date.now(); holdLoop(); }));
['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach(ev => $('btnStop').addEventListener(ev, holdEnd));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
