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
      if (d.type === 'np') { $('cpSpotBox').classList.add('on'); $('cpNP').innerHTML = (d.img ? `<img src="${esc(d.img)}" alt="">` : '') + esc(d.text ? '🎵 ' + d.text : '🎵 Spotify in pausa'); }
    } catch {} };
  } catch {}
}

/* ══ 2. USCITA DI GRUPPO ════════════════════════════════════ */
const uid = new URLSearchParams(location.search).get('devuid') || store.get('uid', '') || (() => { const u = crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 12); store.set('uid', u); return u; })();
const G = { es: null, members: {}, markers: {}, lastPos: 0, pending: null, fromGroup: false };
const grpId = () => store.get('grp', '');
const grpLink = () => `${location.origin}${location.pathname}?gruppo=${grpId()}`;
const myName = () => store.get('myName', '') || 'Pilota';

(() => { // entra da link ?gruppo=
  const p = new URLSearchParams(location.search), g = p.get('gruppo');
  if (g && /^viceride-g-[0-9a-z]+$/.test(g)) { store.set('grp', g); history.replaceState(null, '', location.pathname); setTimeout(() => { show('grp'); paintGrp(); if (!store.get('myName', '')) { toast('Scrivi il tuo nome per il gruppo', 3500); $('myName').focus(); } }, 300); }
})();

function grpListen() { if (grpId()) rtJoin(grpId()); else rtLeave(); paintGrp(); }
RT.on('_state', st => { $('grpState').textContent = st === 'ok' ? 'in tempo reale ✓' : 'riconnessione…';
  if (st === 'ok') { rtPub('hello', { type: 'hello' }); if (NAV.dest && navActive()) grpSendDest(); } });
const member = d => (G.members[d.id] = { ...(G.members[d.id] || {}), name: d.name || 'Pilota', seen: Date.now() });
RT.on('hello', d => { const m = member(d); if (Date.now() - d.ts < 60000) toast(`👥 ${m.name} è nel gruppo`); rtPub('here', { type: 'here' }); paintGrp(); });
RT.on('here', d => { member(d); paintGrp(); });
RT.on('pos', d => { const m = member(d); Object.assign(m, { lat: d.lat, lon: d.lon, kmh: d.kmh, hd: d.hd }); grpMarker(d.id); });
RT.on('dest', d => {
  if (!d.dest || Date.now() - d.ts > 6 * 3600e3) return;     // destinazioni vecchie (di un'altra uscita) ignorate
  const m = member(d); bell(1320, 0, .3); bell(1760, .12, .4);
  if (navActive()) { if (NAV.dest && hav(NAV.dest, d.dest) < 80) return; G.fromGroup = true; navSetDest(d.dest); toast(`👥 ${m.name}: si va a ${d.dest.title}`, 5000); }
  else { G.pending = d.dest; $('coDest').textContent = `${m.name}: ${d.dest.title}`; $('coCard').classList.add('on'); }
  paintGrp();
});
RT.on('bye', d => { delete G.members[d.id]; G.markers[d.id]?.remove(); delete G.markers[d.id]; paintGrp(); });
function grpSendDest() { if (grpId() && NAV.dest) rtPub('dest', { type: 'dest', dest: { title: NAV.dest.title, sub: NAV.dest.sub || '', lat: NAV.dest.lat, lon: NAV.dest.lon } }, true); }
function grpOnRoute() { if (G.fromGroup) { G.fromGroup = false; return; } if (!G.sentFor || hav(G.sentFor, NAV.dest) > 80) { G.sentFor = { lat: NAV.dest.lat, lon: NAV.dest.lon }; grpSendDest(); } }
function grpSendPos(pos, kmh) {            // in tempo reale: ogni 2 secondi
  if (!grpId() || Date.now() - G.lastPos < 2000) return;
  G.lastPos = Date.now();
  rtPub('pos', { type: 'pos', lat: +pos.lat.toFixed(6), lon: +pos.lon.toFixed(6), kmh, hd: Math.round(NAV.heading || 0) });
}
/* marcatori che scorrono fluidi tra un aggiornamento e l'altro */
function grpMarker(id) {
  const mem = G.members[id]; if (!NAV.map || !mem || mem.lat == null) return;
  let mk = G.markers[id];
  if (!mk) { const el = document.createElement('div'); el.className = 'buddy'; mk = G.markers[id] = new maplibregl.Marker({ element: el }).setLngLat([mem.lon, mem.lat]).addTo(NAV.map); mk._to = [mem.lon, mem.lat]; }
  mk.getElement().innerHTML = `<i></i><span>${esc(mem.name)}${mem.kmh != null ? ' · ' + mem.kmh : ''}</span>`;
  const cur = mk.getLngLat(); mk._from = [cur.lng, cur.lat]; mk._to = [mem.lon, mem.lat]; mk._t0 = performance.now();
  if (!G.anim) G.anim = requestAnimationFrame(grpAnim);
}
function grpAnim(now) {
  let more = false;
  Object.values(G.markers).forEach(mk => { if (!mk._t0) return; const k = Math.min(1, (now - mk._t0) / 1900);
    mk.setLngLat([mk._from[0] + (mk._to[0] - mk._from[0]) * k, mk._from[1] + (mk._to[1] - mk._from[1]) * k]); if (k < 1) more = true; else mk._t0 = 0; });
  G.anim = more ? requestAnimationFrame(grpAnim) : 0;
}
function onNavTick(pos, kmh) { grpSendPos(pos, kmh); sendStatus(false); }
const _onPos = onPos;           // anche dal cruscotto (giro senza navigatore) gli amici ti vedono
onPos = function (p) { _onPos(p); if (!navActive() && p.coords.accuracy <= 60) grpSendPos({ lat: p.coords.latitude, lon: p.coords.longitude }, Math.round((p.coords.speed || 0) * 3.6)); };

function paintGrp() {
  const g = grpId(); $('myName').value = store.get('myName', '');
  if (!g) $('grpState').textContent = 'nessuno'; else if (!RT.ok) $('grpState').textContent = 'collegamento…';
  $('btnGrpShare').style.display = $('btnGrpLeave').style.display = g ? '' : 'none';
  $('btnGrpNew').textContent = g ? 'Crea un gruppo nuovo' : 'Crea un gruppo';
  const now = Date.now(), here = NAV.pos || store.get('park', null);
  Object.entries(G.members).forEach(([id, m]) => { if (now - m.seen > 600000) { delete G.members[id]; G.markers[id]?.remove(); delete G.markers[id]; } });
  $('grpMembers').innerHTML = [`<div class="item"><span>🏍 ${esc(myName())} <small>tu</small></span><b>✓</b></div>`,
    ...Object.values(G.members).map(m => `<div class="item"><span>🏍 ${esc(m.name)}<small>${Math.round((now - m.seen) / 1000) < 20 ? 'live' : Math.round((now - m.seen) / 1000) < 60 ? 'adesso' : Math.round((now - m.seen) / 60000) + ' min fa'}${m.kmh != null ? ' · ' + m.kmh + ' km/h' : ''}</small></span><b>${here && m.lat != null ? (hav(here, m) / 1000).toFixed(1) + ' km' : '·'}</b></div>`)].join('');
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
$('btnGrpLeave').onclick = async () => { await rtPub('bye', { type: 'bye' }); store.set('grp', ''); grpListen(); Object.values(G.markers).forEach(m => m.remove()); G.markers = {}; G.members = {}; paintGrp(); toast('Sei uscito dal gruppo'); };
{ const prev = $('coGo').onclick; $('coGo').onclick = e => { if (G.pending) { const d = G.pending; G.pending = null; G.fromGroup = true; $('coCard').classList.remove('on'); startNav(d); } else prev(e); }; }
{ const prevX = $('coX').onclick; $('coX').onclick = e => { G.pending = null; prevX(e); }; }
setInterval(() => { if ($('grp').classList.contains('on')) paintGrp(); }, 3000);
if (!cpParam) grpListen();

/* ══ 3. SPOTIFY COLLEGATO AL TUO PROFILO (Web API, OAuth PKCE) ══ */
const SP = { api: 'https://api.spotify.com/v1', np: '' };
const SP_DEFAULT = '5e12a72ea5c44c4fa087ea61fe3b6b94';   // app "VICE RIDE" su developer.spotify.com
const spCid = () => store.get('spCid', '') || SP_DEFAULT;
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
    const it = st?.item, art = (it?.artists || []).map(a => a.name).join(', '), img = spImg(it?.album, 300);
    const t = it ? `${it.name} — ${art}` : '', txt = st?.is_playing && t ? t : '';
    $('spNP').innerHTML = it ? `${img ? `<img src="${esc(img)}" alt="">` : ''}<div><b>${esc(it.name)}</b><small>${esc(art)}</small><small>${st.is_playing ? '▶ in riproduzione' : '⏸ in pausa'}</small></div>` : '<div><small>Niente in riproduzione: cerca un brano qui sotto</small></div>';
    $('spNP').classList.toggle('on', true);
    if (ride && $('radioSel').value === 'spotify') $('radioNow').innerHTML = txt ? `${img ? `<img src="${esc(spImg(it.album, 64))}" alt="">` : ''}🎵 ${esc(txt)}` : '🎵 Spotify in pausa';
    if (txt !== SP.np) { SP.np = txt; post(coId(), { type: 'np', text: txt, img: spImg(it?.album, 300) }); }
  } catch {}
}
function spotStart() {
  if (!store.get('spTok', null)) { toast('Collega prima il tuo Spotify (menu → Spotify)', 4000); return; }
  spPlay().catch(e => toast('Spotify: ' + e.message)); $('radioNow').textContent = '🎵 Spotify';
}
setInterval(() => { if (store.get('spTok', null) && (ride || navActive() || $('spot').classList.contains('on'))) spNow(); }, 8000);
function spImg(album, size) { const I = album?.images || []; return (I.slice().sort((a, b) => Math.abs((a.width || 300) - size) - Math.abs((b.width || 300) - size))[0] || {}).url || ''; }

/* ricerca brani, come nell'app Spotify (Spotify ora consente al massimo 10 risultati per tipo) */
let spQT = 0;
async function spSearch(q) {
  const box = $('spRes');
  if (q.length < 2) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="note">Cerco…</div>';
  try {
    const r = await sp(`/search?type=track,album,playlist&limit=10&q=${encodeURIComponent(q)}`);
    const tr = (r.tracks?.items || []).filter(Boolean), al = (r.albums?.items || []).filter(Boolean).slice(0, 4), pl = (r.playlists?.items || []).filter(Boolean).slice(0, 4);
    const row = (img, title, sub, attrs, q2) => `<div class="spRow" ${attrs}><img src="${esc(img)}" alt="" loading="lazy"><span><b>${esc(title)}</b><small>${esc(sub)}</small></span>${q2 ? `<button class="spQ" ${q2}>＋</button>` : ''}<i>▶</i></div>`;
    box.innerHTML = (tr.length ? '<h4>BRANI</h4>' : '') + tr.map(t => row(spImg(t.album, 64), t.name, `${t.artists.map(a => a.name).join(', ')} · ${t.album?.name || ''}`, `data-track="${esc(t.uri)}"`, `data-queue="${esc(t.uri)}"`)).join('')
      + (al.length ? '<h4>ALBUM</h4>' : '') + al.map(a => row(spImg(a, 64), a.name, a.artists.map(x => x.name).join(', '), `data-ctx="${esc(a.uri)}"`)).join('')
      + (pl.length ? '<h4>PLAYLIST</h4>' : '') + pl.map(p => row(spImg(p, 64), p.name, 'Playlist' + (p.owner?.display_name ? ' · ' + p.owner.display_name : ''), `data-ctx="${esc(p.uri)}"`)).join('')
      || '<div class="note">Nessun risultato</div>';
    box.querySelectorAll('[data-track]').forEach(e => e.onclick = () => spPlay({ uris: [e.dataset.track] }).then(() => toast('🎵 Parte!')).catch(er => toast('Spotify: ' + er.message)));
    box.querySelectorAll('[data-ctx]').forEach(e => e.onclick = () => spPlay({ context_uri: e.dataset.ctx }).then(() => toast('🎵 Parte!')).catch(er => toast('Spotify: ' + er.message)));
    box.querySelectorAll('[data-queue]').forEach(b => b.onclick = ev => { ev.stopPropagation();
      sp('/me/player/queue?uri=' + encodeURIComponent(b.dataset.queue), { method: 'POST' }).then(() => toast('➕ Aggiunto in coda')).catch(er => toast('Spotify: ' + (er.status === 404 ? 'avvia prima la musica' : er.message))); });
  } catch (e) { box.innerHTML = `<div class="note">Ricerca non riuscita: ${esc(e.message)}</div>`; }
}
$('spQ').oninput = () => { clearTimeout(spQT); spQT = setTimeout(() => spSearch($('spQ').value.trim()), 400); };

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
  $('spCtl').classList.toggle('on', !!tok); $('spNP').innerHTML = ''; $('spSearchBox').style.display = tok ? '' : 'none';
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
