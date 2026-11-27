/* VICE RIDE — CANALE VOCE di gruppo (WebRTC, voce diretta tra i telefoni)
   • Con internet: si entra nel canale del gruppo, la segnalazione passa dal canale cifrato in tempo reale.
   • Senza internet: tutti sulla stessa rete Wi-Fi (es. hotspot di un telefono); chi crea il canale
     abbina gli altri con due QR, poi i telefoni si collegano tra loro direttamente. */
'use strict';
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
/* server di inoltro (TURN, es. Metered): serve quando l'operatore blocca il collegamento diretto.
   Le credenziali NON stanno nel codice pubblico: le inserisce chi ha l'account (📡 → Server di inoltro)
   e l'app le passa agli altri del gruppo dentro il canale cifrato. */
const turnCfg = () => store.get('turnCfg', null);
function turnServers(c = turnCfg()) {
  if (!c?.u || !c?.p) return [];
  const h = c.host || 'global.relay.metered.ca';
  return [{ urls: [`turn:${h}:80`, `turn:${h}:80?transport=tcp`, `turn:${h}:443`, `turns:${h}:443?transport=tcp`], username: c.u, credential: c.p }];
}
const V = { mode: null, host: false, stream: null, peers: {}, early: {}, muted: false, hub: null, wake: null, sid: '', ice: STUN, beat: 0 };
async function vxIce() { return [...STUN, ...turnServers()]; }
/* condivisione delle credenziali col gruppo (solo nel canale cifrato) */
const shareTurn = () => { const c = turnCfg(); if (c?.own && grpId()) rtPub('cfg', { type: 'turncfg', c: { u: c.u, p: c.p, host: c.host } }); };
RT.on('turncfg', d => { const c = turnCfg(); if (d.c?.u && !c?.own && (c?.u !== d.c.u || c?.p !== d.c.p)) { store.set('turnCfg', { ...d.c, own: false }); V.ice = [...STUN, ...turnServers()]; paintVox(); } });
RT.on('hello', shareTurn); RT.on('vjoin', shareTurn);

/* ── microfono e connessioni ── */
async function vxMic() {
  if (V.stream) return true;
  try {
    V.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    try { V.wake = await navigator.wakeLock?.request('screen'); } catch {}
    return true;
  } catch { toast('Serve il permesso al microfono', 4000); return false; }
}
function vxPeer(id, name, signal, ice, withDc) {
  const pc = new RTCPeerConnection({ iceServers: ice, bundlePolicy: 'max-bundle' });
  V.stream.getTracks().forEach(t => pc.addTrack(t, V.stream));
  const p = V.peers[id] = { id, name, pc, q: [], signal, level: 0 };
  if (withDc) { p.dc = pc.createDataChannel('vr', { negotiated: true, id: 0 }); p.dc.onmessage = e => vxDc(p, e.data); p.dc.onopen = () => vxDcOpen(p); p.dc.onclose = () => vxGone(p.id); }
  pc.ontrack = e => {
    if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; p.audio.setAttribute('playsinline', ''); document.body.appendChild(p.audio); }
    p.audio.srcObject = e.streams[0] || new MediaStream([e.track]); p.audio.play().catch(() => toast('Tocca lo schermo per sentire gli altri'));
  };
  pc.onicecandidate = e => { if (e.candidate && p.signal) p.signal({ c: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'connected') { bell(1568, 0, .2); vxBitrate(pc); toast(`🎙 ${p.name} è in linea`); }
    if (s === 'connected') p.lost = 0;
    if (V.mode === 'net' && (s === 'failed' || s === 'disconnected')) {           // rete mobile ballerina: riavvia il collegamento
      p.lost = p.lost || Date.now();
      setTimeout(() => vxRestart(p), s === 'failed' ? 0 : 3000);
    } else if (s === 'failed' || s === 'closed') vxGone(id);
    else if (s === 'disconnected') setTimeout(() => { if (pc.connectionState === 'disconnected') vxGone(id); }, 12000);
    paintVox();
  };
  return p;
}
async function vxRestart(p) {
  if (V.peers[p.id] !== p || ['connected', 'closed'].includes(p.pc.connectionState)) return;
  if (Date.now() - p.lost > 45000) { vxGone(p.id); return; }                    // irraggiungibile da 45 s
  if (uid < p.id && p.pc.signalingState === 'stable') {
    try { p.pc.restartIce(); await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart: true })); p.signal({ d: p.pc.localDescription.toJSON() }); } catch {}
  }
  setTimeout(() => vxRestart(p), 8000);
}
function vxBitrate(pc) { pc.getSenders().forEach(s => { if (s.track?.kind !== 'audio') return; const pr = s.getParameters(); pr.encodings = pr.encodings?.length ? pr.encodings : [{}]; pr.encodings[0].maxBitrate = 32000; s.setParameters(pr).catch(() => {}); }); }
async function vxCall(id, name, signal, ice) {
  if (V.peers[id]) return;
  const p = vxPeer(id, name, signal, ice);
  await p.pc.setLocalDescription(await p.pc.createOffer());
  signal({ d: p.pc.localDescription.toJSON() });
}
async function vxSig(id, name, m, signal, ice) {
  let p = V.peers[id];
  if (m.d) {
    if (m.d.type === 'offer' && p && p.pc.signalingState !== 'stable') return;
    if (!p) p = vxPeer(id, name, signal, ice);
    await p.pc.setRemoteDescription(m.d);
    for (const c of [...p.q, ...(V.early[id] || [])]) await p.pc.addIceCandidate(c).catch(() => {});
    p.q = []; delete V.early[id];
    if (m.d.type === 'offer') { await p.pc.setLocalDescription(await p.pc.createAnswer()); signal({ d: p.pc.localDescription.toJSON() }); }
  } else if (m.c) {
    if (!p) (V.early[id] = V.early[id] || []).push(m.c);
    else if (!p.pc.remoteDescription) p.q.push(m.c);
    else p.pc.addIceCandidate(m.c).catch(() => {});
  }
}
function vxGone(id) {
  const p = V.peers[id]; if (!p) return;
  delete V.peers[id]; try { p.pc.close(); } catch {} p.audio?.remove();
  if (V.host) Object.values(V.peers).forEach(o => vxSend(o, { k: 'gone', id }));
  if (p === V.hub) { V.hub = null; toast('Collegamento con chi ha creato il canale perso', 4000); }
  bell(660, 0, .2); paintVox();
}
function vxLeave() {
  if (V.mode === 'net') rtPub('vox', { type: 'vleave' }); clearInterval(V.beat);
  Object.keys(V.peers).forEach(vxGone);
  V.stream?.getTracks().forEach(t => t.stop()); V.stream = null; V.mode = null; V.host = false; V.hub = null;
  try { V.wake?.release(); } catch {} vxCamStop(); $('vxQR').innerHTML = ''; paintVox();
}
function vxMute(on) { V.muted = on ?? !V.muted; V.stream?.getAudioTracks().forEach(t => { t.enabled = !V.muted; }); paintVox(); }

/* ── CON INTERNET: canale del gruppo ── */
const netSignal = to => m => rtPub('sig', { type: 'sig', to, sid: V.sid, m });
async function vxNetJoin() {
  if (!grpId()) { toast('Prima crea o apri un gruppo (👥), poi entra nel canale voce', 4500); return; }
  if (!RT.ok) { toast('Niente internet: usa il canale senza internet qui sotto', 4500); return; }
  if (!await vxMic()) return;
  V.ice = await vxIce();
  V.mode = 'net'; V.sid = Math.random().toString(36).slice(2, 10); paintVox(); bell(1320, 0, .25);
  rtPub('vox', { type: 'vjoin', sid: V.sid });
  clearInterval(V.beat); V.beat = setInterval(vxBeat, 6000);
}
function vxBeat() {                      // ogni 6 s: "ci sono" + pulizia di chi è sparito
  if (V.mode !== 'net') { clearInterval(V.beat); return; }
  rtPub('vox', { type: 'vhere', sid: V.sid });
  Object.values(V.peers).forEach(p => { if (p.seen && Date.now() - p.seen > 30000) vxGone(p.id); });
}
function vxNetMeet(d) {
  if (V.mode !== 'net' || !d.sid) return;
  let p = V.peers[d.id];
  if (p && p.rsid && p.rsid !== d.sid) { vxGone(d.id); p = null; }             // ha riaperto l'app: nuova sessione
  if (p) { p.seen = Date.now(); return; }
  if (uid < d.id) vxCall(d.id, d.name, netSignal(d.id), V.ice).then(() => { const q = V.peers[d.id]; if (q) { q.rsid = d.sid; q.seen = Date.now(); } });
}
RT.on('vjoin', d => { if (V.mode !== 'net') { if (Date.now() - d.ts < 30000) toast(`🎙 ${d.name} è nel canale voce`, 3500); return; } rtPub('vox', { type: 'vhere', sid: V.sid }); vxNetMeet(d); });
RT.on('vhere', vxNetMeet);
RT.on('vleave', d => vxGone(d.id));
RT.on('sig', d => {
  if (V.mode !== 'net' || d.to !== uid) return;
  const p = V.peers[d.id];
  if (p && p.rsid && d.sid && p.rsid !== d.sid) { if (d.m.d?.type !== 'offer') return; vxGone(d.id); }
  vxSig(d.id, d.name, d.m, netSignal(d.id), V.ice).then(() => { const q = V.peers[d.id]; if (q) { q.rsid = d.sid; q.seen = Date.now(); } });
});
RT.on('_state', st => { if (st === 'ok' && V.mode === 'net') rtPub('vox', { type: 'vjoin', sid: V.sid }); });   // rientro dopo un buco di rete
document.addEventListener('visibilitychange', () => { if (!document.hidden && V.mode) { Object.values(V.peers).forEach(p => p.audio?.play().catch(() => {})); if (V.mode === 'net') rtPub('vox', { type: 'vhere', sid: V.sid }); } });

/* ── SENZA INTERNET: stessa rete Wi-Fi, abbinamento con QR ── */
function vxSend(p, o) { try { if (p?.dc?.readyState === 'open') p.dc.send(JSON.stringify(o)); } catch {} }
const hubSignal = to => m => vxSend(V.hub, { k: 'relay', to, m });
function vxDcOpen(p) {
  if (V.host) { vxSend(p, { k: 'roster', list: Object.values(V.peers).filter(o => o !== p && o.dc?.readyState === 'open').map(o => ({ id: o.id, name: o.name })) }); $('vxQR').innerHTML = ''; }
  else { V.hub = p; $('vxQR').innerHTML = ''; }
  paintVox();
}
function vxDc(p, raw) {
  let o; try { o = JSON.parse(raw); } catch { return; }
  if (V.host && o.k === 'relay') vxSend(V.peers[o.to], { k: 'relay', from: p.id, name: p.name, m: o.m });   // il centro smista
  if (!V.host && o.k === 'roster') o.list.forEach(x => vxCall(x.id, x.name, hubSignal(x.id), []));
  if (!V.host && o.k === 'relay') vxSig(o.from, o.name, o.m, hubSignal(o.from), []);
  if (!V.host && o.k === 'gone') vxGone(o.id);
}
const gathered = pc => new Promise(r => { if (pc.iceGatheringState === 'complete') return r(); const t = setTimeout(r, 4000);
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }); });
function slim(sdp) {   // tiene solo l'essenziale (Opus + canale dati + candidati UDP) per stare in un QR
  const L = sdp.split('\r\n'), mA = L.find(l => l.startsWith('m=audio')), opus = (L.find(l => /a=rtpmap:\d+ opus/i.test(l)) || '').match(/rtpmap:(\d+)/)?.[1];
  return L.filter(l => l && !/^a=(extmap|ssrc|ssrc-group|rtcp-fb|msid-semantic)/.test(l) && !/^a=candidate.* tcp /i.test(l)
    && !(opus && /^a=(rtpmap|fmtp|rtcp-fb):(\d+)/.test(l) && l.match(/:(\d+)/)[1] !== opus))
    .map(l => l === mA && opus ? l.replace(/^(m=audio \d+ [\w/]+) .*/, `$1 ${opus}`) : l).join('\r\n') + '\r\n';
}
async function z(str, dir) {
  const s = new Blob([str]).stream().pipeThrough(dir ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw'));
  return dir ? new Uint8Array(await new Response(s).arrayBuffer()) : await new Response(s).text();
}
async function vxPack(desc) {
  const bytes = await z(JSON.stringify({ i: uid, n: myName(), t: desc.type, s: slim(desc.sdp) }), true);
  return 'VR1' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function vxUnpack(code) {
  code = code.trim(); if (!code.startsWith('VR1')) throw new Error('codice non valido');
  const b = atob(code.slice(3).replace(/-/g, '+').replace(/_/g, '/')), u = Uint8Array.from(b, c => c.charCodeAt(0));
  const o = JSON.parse(await z(u, false)); return { id: o.i, name: o.n, d: { type: o.t, sdp: o.s } };
}
function vxShow(code, msg) {
  const q = qrcode(0, 'L'); q.addData(code, 'Byte'); q.make();
  $('vxQR').innerHTML = `<p class="note big2">${msg}</p><div class="qrBox">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>
    <details><summary>Non riesce a inquadrarlo? Copia il codice</summary><button class="link" id="vxCopy">📋 copia codice</button></details>`;
  $('vxCopy').onclick = () => navigator.clipboard.writeText(code).then(() => toast('Codice copiato: incollalo nell\'altro telefono')).catch(() => {});
}
/* fotocamera per leggere il QR */
let camStream = null, camTimer = 0;
function vxCamStop() { clearInterval(camTimer); camStream?.getTracks().forEach(t => t.stop()); camStream = null; $('vxCamBox').classList.remove('on'); }
async function vxScan() {
  return new Promise(async (res, rej) => {
    try { camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { rej(new Error('fotocamera non disponibile')); return; }
    const v = $('vxCam'); v.srcObject = camStream; v.setAttribute('playsinline', ''); await v.play().catch(() => {});
    $('vxCamBox').classList.add('on');
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    $('vxPasteGo').onclick = () => { const t = $('vxPaste').value.trim(); if (t) { vxCamStop(); res(t); } };
    $('vxCamX').onclick = () => { vxCamStop(); rej(new Error('annullato')); };
    camTimer = setInterval(() => {
      if (!v.videoWidth) return;
      const w = Math.min(960, v.videoWidth), h = Math.round(v.videoHeight * w / v.videoWidth); c.width = w; c.height = h; g.drawImage(v, 0, 0, w, h);
      const r = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (r?.data?.startsWith('VR1')) { vxCamStop(); bell(1760, 0, .15); res(r.data); }
    }, 220);
  });
}
async function vxLanHost() {
  if (!await vxMic()) return;
  V.mode = 'lan'; V.host = true; paintVox();
  toast('Canale creato. Ora tocca "Aggiungi persona" per ognuno', 4000);
}
async function vxLanAdd() {            // chi ha creato il canale: legge il QR dell'amico e mostra la risposta
  try {
    const o = await vxUnpack(await vxScan());
    if (V.peers[o.id]) vxGone(o.id);
    const p = vxPeer(o.id, o.name, null, [], true);
    await p.pc.setRemoteDescription(o.d); await p.pc.setLocalDescription(await p.pc.createAnswer()); await gathered(p.pc);
    vxShow(await vxPack(p.pc.localDescription), `Ora <b>${esc(o.name)}</b> inquadra questo codice con "Leggi risposta".`);
  } catch (e) { if (e.message !== 'annullato') toast('Abbinamento non riuscito: ' + e.message, 4000); }
}
async function vxLanJoin() {           // amico: mostra il proprio QR, poi legge la risposta
  if (!await vxMic()) return;
  V.mode = 'lan'; V.host = false; Object.keys(V.peers).forEach(vxGone);
  const p = vxPeer('_hub', 'Canale', null, [], true);
  await p.pc.setLocalDescription(await p.pc.createOffer()); await gathered(p.pc);
  vxShow(await vxPack(p.pc.localDescription), 'Fai inquadrare questo codice a <b>chi ha creato il canale</b> (Aggiungi persona). Poi tocca <b>Leggi risposta</b>.');
  paintVox();
}
async function vxLanAnswer() {
  const p = V.peers._hub; if (!p) { toast('Prima tocca "Unisciti"'); return; }
  try {
    const o = await vxUnpack(await vxScan());
    await p.pc.setRemoteDescription(o.d);
    delete V.peers._hub; p.id = o.id; p.name = o.name; V.peers[o.id] = p;
    $('vxQR').innerHTML = '<p class="note">Collegamento in corso…</p>';
  } catch (e) { if (e.message !== 'annullato') toast('Risposta non valida: ' + e.message, 4000); }
}

/* ── chi sta parlando (livello audio dalle statistiche) ── */
setInterval(async () => {
  if (!V.mode) return;
  for (const p of Object.values(V.peers)) {
    try { (await p.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio' && r.audioLevel != null) p.level = r.audioLevel; }); } catch {}
  }
  document.querySelectorAll('#vxList [data-p]').forEach(e => e.classList.toggle('talk', (V.peers[e.dataset.p]?.level || 0) > 0.04));
}, 400);

/* ── interfaccia ── */
function paintVox() {
  const on = !!V.mode, n = Object.values(V.peers).filter(p => p.pc.connectionState === 'connected').length;
  $('vxState').textContent = !on ? 'spento' : `${V.mode === 'net' ? 'con internet' : V.host ? 'senza internet · sei il centro' : 'senza internet'} · ${n} in linea`;
  $('vxList').innerHTML = !on ? '' : [`<div class="item"><span>🎙 ${esc(myName())} <small>tu${V.muted ? ' · muto' : ''}</small></span><b>${V.muted ? '🔇' : '🟢'}</b></div>`,
    ...Object.values(V.peers).filter(p => p.id !== '_hub').map(p => `<div class="item" data-p="${esc(p.id)}"><span>🏍 ${esc(p.name)}<small>${p.pc.connectionState === 'connected' ? 'in linea' : 'collegamento…'}</small></span><b>🔊</b></div>`)].join('');
  $('vxOff').style.display = on ? 'none' : '';
  $('vxOn').style.display = on ? '' : 'none';
  $('vxLanAdd').style.display = V.mode === 'lan' && V.host ? '' : 'none';
  $('vxLanAns').style.display = V.mode === 'lan' && !V.host && V.peers._hub ? '' : 'none';
  $('vxMute').textContent = V.muted ? '🔇 Microfono spento · tocca per parlare' : '🎙 Microfono aperto · tocca per spegnere';
  $('vxMute').classList.toggle('pink', !V.muted);
  const c = turnCfg(); $('vxTurnState').textContent = c?.u ? (c.own ? 'attivo (tuo)' : 'attivo (dal gruppo)') : 'non impostato';
  if (c?.own) $('vxTurnU').value = c.u;
  const nb = $('navVox'); if (nb) { nb.textContent = on ? (V.muted ? '🔇' : '🎙') : '📡'; nb.classList.toggle('live', on && !V.muted); }
}
$('vxTurnSave').onclick = () => {
  const u = $('vxTurnU').value.trim(), p = $('vxTurnP').value.trim();
  if (!u || !p) { store.set('turnCfg', null); toast('Server di inoltro rimosso'); paintVox(); return; }
  store.set('turnCfg', { u, p, own: true }); V.ice = [...STUN, ...turnServers()]; shareTurn(); toast('✓ Server di inoltro salvato: lo passo anche al gruppo'); paintVox();
};
$('btnVox').onclick = () => { blip(); paintVox(); show('vox'); };
$('vxNet').onclick = vxNetJoin;
$('vxHost').onclick = vxLanHost;
$('vxJoin').onclick = vxLanJoin;
$('vxLanAdd').onclick = vxLanAdd;
$('vxLanAns').onclick = vxLanAnswer;
$('vxMute').onclick = () => vxMute();
$('vxEnd').onclick = () => { vxLeave(); toast('Sei uscito dal canale voce'); };
$('vxBack').onclick = () => show(navActive() ? 'nav' : 'menu');
$('navVox').onclick = () => { if (V.mode) { vxMute(); toast(V.muted ? '🔇 Microfono spento' : '🎙 Microfono aperto'); } else { paintVox(); show('vox'); } };
paintVox();
