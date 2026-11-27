/* VICE RIDE v6 — co-pilota in tempo reale, uscite di gruppo, Spotify collegato al profilo */
'use strict';
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const post = (topic, obj) => fetch(NTFY + topic, { method: 'POST', body: JSON.stringify(obj) }).catch(() => {});
const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/* ══ 1. CO-PILOTA IN TEMPO REALE ═══════════════════════════
   Cristiana cambia destinazione o aggiunge una tappa: se stai navigando il percorso si ricalcola da solo
   (solo un suono e un avviso a schermo, niente voce). Lei riceve lo stato del viaggio. */
function coIncoming(d) {
  if (!navActive()) return false;                          // non navighi: compare la scheda ▶ NAVIGA
  geocodeText(d.text).then(p => {
    if (d.type === 'stop') { navAddStop(p); toast(`➕ Cristiana ha aggiunto la tappa: ${p.title}`, 5000); }
    else { navSetDest(p); toast(`📍 Cristiana ha cambiato destinazione: ${p.title}`, 5000); }
    post(coId(), { type: 'status', text: d.type === 'stop' ? `Tappa aggiunta: ${p.title}` : `Nuova destinazione: ${p.title}` });
  }).catch(() => { toast(`Non trovo "${d.text}"`, 4000); post(coId(), { type: 'status', text: `Non trovo "${d.text}": scrivilo meglio` }); });
  return true;
}
let lastStatus = 0;
function sendStatus(force) {
  if (cpParam || !NAV.route || !NAV.dest) return;
  if (!force && Date.now() - lastStatus < 60000) return;
  lastStatus = Date.now();
  const stops = NAV.stops.length ? ` · ${NAV.stops.length} tappa${NAV.stops.length > 1 ? 'e' : ''}` : '';
  post(coId(), { type: 'status', text: `Verso ${NAV.dest.title}${stops} · ${$('navLeft').textContent} · arrivo ${$('navEta').textContent}` });
}
function onRouteReady() { setTimeout(() => sendStatus(true), 500); grpOnRoute(); }

if (cpParam) {
  $('cpStop').onclick = async () => {
    const d = $('cpDest').value.trim(); if (!d) { toast('Scrivi la tappa'); return; }
    if (await cpSend({ type: 'stop', text: d })) toast('➕ Tappa inviata a Francesco');
  };
  $('cpSpotBox').querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => { cpSend({ type: 'spot', cmd: b.dataset.cmd }); });
  try {
    const es = new EventSource(NTFY + cpParam + '/sse');
    es.onmessage = e => { try { const m = JSON.parse(e.data); const d = JSON.parse(m.message || '{}');
      if (d.type === 'status') { $('cpStatus').style.display = ''; $('cpStatus').innerHTML = `<span>🏍 ${esc(d.text)}</span>`; }
      if (d.type === 'np') { $('cpSpotBox').classList.add('on'); $('cpNP').textContent = d.text ? '🎵 ' + d.text : '🎵 Spotify in pausa'; }
    } catch {} };
  } catch {}
}

/* ══ 2. USCITA DI GRUPPO ════════════════════════════════════ */
const uid = store.get('uid', '') || (() => { const u = crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 12); store.set('uid', u); return u; })();
const G = { es: null, members: {}, markers: {}, lastPos: 0, pending: null, fromGroup: false };
const grpId = () => store.get('grp', '');
const grpLink = () => `${location.origin}${location.pathname}?gruppo=${grpId()}`;
const myName = () => store.get('myName', '') || 'Pilota';

(() => { // entra da link ?gruppo=
  const p = new URLSearchParams(location.search), g = p.get('gruppo');
  if (g && /^viceride-g-[0-9a-z]+$/.test(g)) { store.set('grp', g); history.replaceState(null, '', location.pathname); setTimeout(() => { show('grp'); paintGrp(); if (!store.get('myName', '')) { toast('Scrivi il tuo nome per il gruppo', 3500); $('myName').focus(); } }, 300); }
})();

function grpListen() {
  try { G.es?.close(); } catch {} G.es = null;
  if (!grpId()) return;
  G.es = new EventSource(NTFY + grpId() + '/sse');
  G.es.onopen = () => { $('grpState').textContent = 'collegato ✓'; post(grpId(), { type: 'hello', id: uid, name: myName() }); };
  G.es.onerror = () => { $('grpState').textContent = 'riconnessione…'; };
  G.es.onmessage = e => {
    let m, d; try { m = JSON.parse(e.data); d = JSON.parse(m.message || '{}'); } catch { return; }
    if (m.event !== 'message' || d.id === uid || Date.now() / 1000 - (m.time || 0) > 300) return;
    const mem = G.members[d.id] = { ...(G.members[d.id] || {}), name: d.name || 'Pilota', seen: Date.now() };
    if (d.type === 'hello') { toast(`👥 ${mem.name} è nel gruppo`); if (NAV.dest && navActive()) grpSendDest(); }
    if (d.type === 'pos') { Object.assign(mem, { lat: d.lat, lon: d.lon, kmh: d.kmh }); grpMarker(d.id); }
    if (d.type === 'dest' && d.dest) {
      bell(1320, 0, .3); bell(1760, .12, .4);
      if (navActive()) { if (NAV.dest && hav(NAV.dest, d.dest) < 80) return; G.fromGroup = true; navSetDest(d.dest); toast(`👥 ${mem.name}: si va a ${d.dest.title}`, 5000); }
      else { G.pending = d.dest; $('coDest').textContent = `${mem.name}: ${d.dest.title}`; $('coCard').classList.add('on'); }
    }
    if (d.type === 'bye') { delete G.members[d.id]; G.markers[d.id]?.remove(); delete G.markers[d.id]; }
    paintGrp();
  };
}
function grpSendDest() { if (grpId() && NAV.dest) post(grpId(), { type: 'dest', id: uid, name: myName(), dest: { title: NAV.dest.title, sub: NAV.dest.sub || '', lat: NAV.dest.lat, lon: NAV.dest.lon } }); }
function grpOnRoute() { if (G.fromGroup) { G.fromGroup = false; return; } if (!G.sentFor || hav(G.sentFor, NAV.dest) > 80) { G.sentFor = { lat: NAV.dest.lat, lon: NAV.dest.lon }; grpSendDest(); } }
function grpSendPos(pos, kmh) {
  if (!grpId() || Date.now() - G.lastPos < 15000) return;
  G.lastPos = Date.now();
  post(grpId(), { type: 'pos', id: uid, name: myName(), lat: +pos.lat.toFixed(5), lon: +pos.lon.toFixed(5), kmh });
}
function grpMarker(id) {
  const mem = G.members[id]; if (!NAV.map || mem.lat == null) return;
  let mk = G.markers[id];
  if (!mk) { const el = document.createElement('div'); el.className = 'buddy'; mk = G.markers[id] = new maplibregl.Marker({ element: el }).setLngLat([mem.lon, mem.lat]).addTo(NAV.map); }
  mk.getElement().innerHTML = `<i></i><span>${esc(mem.name)}${mem.kmh != null ? ' · ' + mem.kmh : ''}</span>`;
  mk.setLngLat([mem.lon, mem.lat]);
}
function onNavTick(pos, kmh) { grpSendPos(pos, kmh); sendStatus(false); }
const _onPos = onPos;           // anche dal cruscotto (giro senza navigatore) gli amici ti vedono
onPos = function (p) { _onPos(p); if (!navActive() && p.coords.accuracy <= 60) grpSendPos({ lat: p.coords.latitude, lon: p.coords.longitude }, Math.round((p.coords.speed || 0) * 3.6)); };

function paintGrp() {
  const g = grpId(); $('myName').value = store.get('myName', '');
  $('grpState').textContent = g ? (G.es ? $('grpState').textContent.replace('nessuno', 'collegato ✓') : 'collegamento…') : 'nessuno';
  $('btnGrpShare').style.display = $('btnGrpLeave').style.display = g ? '' : 'none';
  $('btnGrpNew').textContent = g ? 'Crea un gruppo nuovo' : 'Crea un gruppo';
  const now = Date.now(), here = NAV.pos || store.get('park', null);
  Object.entries(G.members).forEach(([id, m]) => { if (now - m.seen > 600000) { delete G.members[id]; G.markers[id]?.remove(); delete G.markers[id]; } });
  $('grpMembers').innerHTML = [`<div class="item"><span>🏍 ${esc(myName())} <small>tu</small></span><b>✓</b></div>`,
    ...Object.values(G.members).map(m => `<div class="item"><span>🏍 ${esc(m.name)}<small>${Math.round((now - m.seen) / 1000) < 60 ? 'adesso' : Math.round((now - m.seen) / 60000) + ' min fa'}${m.kmh != null ? ' · ' + m.kmh + ' km/h' : ''}</small></span><b>${here && m.lat != null ? (hav(here, m) / 1000).toFixed(1) + ' km' : '·'}</b></div>`)].join('');
}
$('btnGrp').onclick = () => { blip(); paintGrp(); show('grp'); };
$('myName').onchange = e => { store.set('myName', e.target.value.trim().slice(0, 16)); paintGrp(); };
$('btnGrpNew').onclick = () => {
  if (!store.get('myName', '')) { toast('Prima scrivi il tuo nome'); $('myName').focus(); return; }
  store.set('grp', 'viceride-g-' + crypto.getRandomValues(new Uint32Array(3)).join('').slice(0, 18)); G.members = {}; grpListen(); paintGrp(); $('btnGrpShare').click();
};
$('btnGrpShare').onclick = async () => {
  const text = `🏍 Uscita in moto con ${myName()}: apri il link con VICE RIDE e vedrai dove andiamo e dove siamo.`;
  try { if (navigator.share) await navigator.share({ title: 'VICE RIDE · Gruppo', text, url: grpLink() }); else { await navigator.clipboard.writeText(grpLink()); toast('Link del gruppo copiato'); } } catch {}
};
$('btnGrpLeave').onclick = () => { post(grpId(), { type: 'bye', id: uid, name: myName() }); store.set('grp', ''); grpListen(); Object.values(G.markers).forEach(m => m.remove()); G.markers = {}; G.members = {}; paintGrp(); toast('Sei uscito dal gruppo'); };
{ const prev = $('coGo').onclick; $('coGo').onclick = e => { if (G.pending) { const d = G.pending; G.pending = null; G.fromGroup = true; $('coCard').classList.remove('on'); startNav(d); } else prev(e); }; }
{ const prevX = $('coX').onclick; $('coX').onclick = e => { G.pending = null; prevX(e); }; }
setInterval(() => { if ($('grp').classList.contains('on')) paintGrp(); Object.keys(G.markers).forEach(grpMarker); }, 10000);
if (!cpParam) grpListen();

/* ══ 3. SPOTIFY COLLEGATO AL TUO PROFILO (Web API, OAuth PKCE) ══ */
const SP = { api: 'https://api.spotify.com/v1', np: '' };
const spCid = () => store.get('spCid', '');
const spRedirect = () => location.origin + location.pathname;
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function spLogin() {
  const v = b64u(crypto.getRandomValues(new Uint8Array(48))), st = b64u(crypto.getRandomValues(new Uint8Array(12)));
  store.set('spPkce', { v, st });
  const ch = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({ client_id: spCid(), response_type: 'code', redirect_uri: spRedirect(),
    code_challenge_method: 'S256', code_challenge: ch, state: st,
    scope: 'user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative user-read-private' });
}
async function spToken(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: spCid(), ...body }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || r.status);
  const t = store.get('spTok', {}); store.set('spTok', { access: j.access_token, refresh: j.refresh_token || t.refresh, exp: Date.now() + (j.expires_in - 60) * 1000 });
}
async function spAccess() {
  const t = store.get('spTok', null); if (!t?.refresh) throw new Error('non collegato');
  if (Date.now() > t.exp) await spToken({ grant_type: 'refresh_token', refresh_token: t.refresh });
  return store.get('spTok').access;
}
async function sp(path, opt = {}) {
  const r = await fetch(SP.api + path, { ...opt, headers: { Authorization: 'Bearer ' + await spAccess(), 'Content-Type': 'application/json' } });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(j?.error?.message || r.status); e.status = r.status; e.reason = j?.error?.reason; throw e; }
  return j;
}
(async () => { // ritorno dal login Spotify
  const p = new URLSearchParams(location.search), code = p.get('code'), st = p.get('state'), pk = store.get('spPkce', null);
  if (p.get('error') && pk) { history.replaceState(null, '', location.pathname); toast('Spotify: accesso annullato'); return; }
  if (!code || !pk || st !== pk.st) return;
  history.replaceState(null, '', location.pathname);
  try { await spToken({ grant_type: 'authorization_code', code, redirect_uri: spRedirect(), code_verifier: pk.v }); store.set('spPkce', null);
    const me = await sp('/me'); store.set('spUser', me.display_name || me.id); toast('🎵 Spotify collegato: ' + (me.display_name || me.id), 3500); show('spot'); paintSpot();
  } catch (e) { toast('Spotify: ' + e.message, 5000); show('spot'); paintSpot(); }
})();

/* riproduzione sul dispositivo Spotify attivo (Spotify Connect) */
async function spPlay(body) {
  try { await sp('/me/player/play', { method: 'PUT', body: body ? JSON.stringify(body) : undefined }); }
  catch (e) {
    if (e.status !== 404) throw e;                         // nessun dispositivo attivo: prova a usare l'iPhone
    const { devices = [] } = await sp('/me/player/devices') || {};
    const dev = devices.find(d => d.type === 'Smartphone') || devices[0];
    if (!dev) { toast('Apri l\'app Spotify un attimo, poi riprova', 4000); location.href = 'spotify:'; return; }
    await sp('/me/player/play?device_id=' + dev.id, { method: 'PUT', body: JSON.stringify(body || {}) });
  }
  setTimeout(spNow, 1200);
}
async function spCmd(cmd) {
  try {
    if (cmd === 'next') await sp('/me/player/next', { method: 'POST' });
    else if (cmd === 'prev') await sp('/me/player/previous', { method: 'POST' });
    else { const st = await sp('/me/player'); if (st?.is_playing) await sp('/me/player/pause', { method: 'PUT' }); else await spPlay(); }
    setTimeout(spNow, 900);
  } catch (e) { toast('Spotify: ' + (e.status === 403 ? 'serve Spotify Premium' : e.message)); }
}
function spotRemote(cmd) { if (['next', 'prev', 'toggle'].includes(cmd) && store.get('spTok', null)) { spCmd(cmd); toast(cmd === 'next' ? '⏭ Cristiana ha cambiato canzone' : cmd === 'prev' ? '⏮ Canzone precedente' : '⏯ Cristiana: play/pausa'); } }
async function spNow() {
  try {
    const st = await sp('/me/player/currently-playing');
    const t = st?.item ? `${st.item.name} — ${(st.item.artists || []).map(a => a.name).join(', ')}` : '';
    const txt = st?.is_playing && t ? t : '';
    $('spNP').textContent = txt ? '▶ ' + txt : (t ? '⏸ ' + t : 'Niente in riproduzione');
    if (ride && $('radioSel').value === 'spotify') $('radioNow').textContent = txt ? '🎵 ' + txt : '🎵 Spotify in pausa';
    if (txt !== SP.np) { SP.np = txt; post(coId(), { type: 'np', text: txt }); }
  } catch {}
}
function spotStart() {
  if (!store.get('spTok', null)) { toast('Collega prima il tuo Spotify (menu → Spotify)', 4000); return; }
  spPlay().catch(e => toast('Spotify: ' + e.message)); $('radioNow').textContent = '🎵 Spotify';
}
setInterval(() => { if (store.get('spTok', null) && (ride || navActive() || $('spot').classList.contains('on'))) spNow(); }, 15000);

async function spLists() {
  $('spLists').innerHTML = '<div class="note">Carico le tue playlist…</div>';
  let items = [];
  try { items = (await sp('/me/playlists?limit=30')).items || []; } catch (e) { items = null; }
  const saved = store.get('spSaved', []);
  const row = (name, uri, sub) => `<div class="item" data-uri="${esc(uri)}"><span>${esc(name)}<small>${esc(sub || '')}</small></span><b>▶</b></div>`;
  $('spLists').innerHTML =
    `<div class="destBox"><input id="spLink" placeholder="Incolla il link di una playlist o un album" autocomplete="off"><button class="big" id="spLinkGo">▶ Suona questo link</button></div>` +
    saved.map(s => row(s.name, s.uri, '⭐ salvata')).join('') +
    (items ? items.filter(Boolean).map(p => row(p.name, p.uri, `${p.tracks?.total ?? ''} brani`)).join('') : '<div class="note">Spotify non dà a questa app l\'elenco delle playlist: incolla il link (Condividi → Copia link) qui sopra.</div>');
  $('spLists').querySelectorAll('[data-uri]').forEach(e => e.onclick = () => spPlay({ context_uri: e.dataset.uri }).then(() => toast('🎵 Parte!')).catch(er => toast('Spotify: ' + er.message)));
  $('spLinkGo').onclick = () => {
    const m = $('spLink').value.match(/(playlist|album|artist)[/:]([A-Za-z0-9]{22})/); if (!m) { toast('Link Spotify non valido'); return; }
    const uri = `spotify:${m[1]}:${m[2]}`;
    store.set('spSaved', [{ name: '🔗 ' + m[1] + ' ' + m[2].slice(0, 6), uri }, ...saved.filter(s => s.uri !== uri)].slice(0, 8));
    spPlay({ context_uri: uri }).then(() => { toast('🎵 Parte!'); spLists(); }).catch(er => toast('Spotify: ' + er.message));
  };
}
function paintSpot() {
  const cid = spCid(), tok = store.get('spTok', null);
  $('spCtl').classList.toggle('on', !!tok); $('spNP').textContent = '';
  if (!cid) {
    $('spAcc').innerHTML = `<ol class="steps">
      <li>Apri <b>developer.spotify.com/dashboard</b> col tuo account Spotify <b>Premium</b> e premi <b>Create app</b>.</li>
      <li>Nome: <b>VICE RIDE</b> · Redirect URI: <b>${esc(spRedirect())}</b> · API: <b>Web API</b>. Salva.</li>
      <li>In <b>User Management</b> aggiungi l'email Spotify di chi userà l'app (es. Cristiana; massimo 5 persone).</li>
      <li>Copia il <b>Client ID</b> e incollalo qui:</li></ol>
      <input id="spCidIn" class="txt" placeholder="Client ID" autocomplete="off"><button class="big pink" id="spSave">Collega Spotify</button>`;
    $('spSave').onclick = () => { const v = $('spCidIn').value.trim(); if (!/^[0-9a-f]{32}$/i.test(v)) { toast('Client ID non valido (32 caratteri)'); return; } store.set('spCid', v); spLogin(); };
  } else if (!tok) {
    $('spAcc').innerHTML = `<button class="big pink" id="spIn">🎵 Accedi con Spotify</button><button class="link" id="spCidReset">cambia Client ID</button>`;
    $('spIn').onclick = spLogin; $('spCidReset').onclick = () => { store.set('spCid', ''); paintSpot(); };
  } else {
    $('spAcc').innerHTML = `<div class="item"><span>🎵 Collegato come<small>la musica suona sul tuo dispositivo Spotify</small></span><b>${esc(store.get('spUser', '?'))}</b></div><button class="link" id="spOut">scollega</button>`;
    $('spOut').onclick = () => { store.set('spTok', null); store.set('spUser', ''); paintSpot(); };
    spNow(); spLists();
  }
}
$('spCtl').querySelectorAll('[data-sp]').forEach(b => b.onclick = () => spCmd(b.dataset.sp));
$('btnSpot').onclick = () => { blip(); paintSpot(); show('spot'); };
