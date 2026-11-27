/* VICE RIDE — canale in tempo reale (MQTT su WebSocket, cifrato end-to-end con AES-GCM)
   Il server vede solo un argomento anonimo e dati cifrati: la chiave sta nel codice del gruppo, che conosce solo chi ha il link. */
'use strict';
const RT = {
  cli: null, base: null, key: null, gid: null, ok: false, handlers: {}, brokers: [
    'wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'],
  bi: 0, fails: 0,
  on(type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); },
  emit(type, d, sub) { (this.handlers[type] || []).forEach(f => { try { f(d, sub); } catch (e) { console.warn(e); } }); (this.handlers['*'] || []).forEach(f => f(d, sub)); }
};
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function rtJoin(gid) {
  rtLeave();
  if (!gid || typeof mqtt === 'undefined') return;
  const enc = new TextEncoder();
  RT.gid = gid;
  RT.base = 'viceride/' + hex(await crypto.subtle.digest('SHA-256', enc.encode('vr-topic|' + gid))).slice(0, 32);
  RT.key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode('vr-key|' + gid)), 'AES-GCM', false, ['encrypt', 'decrypt']);
  rtConnect();
}
function rtConnect() {
  const url = RT.brokers[RT.bi % RT.brokers.length];
  const cli = RT.cli = mqtt.connect(url, { clientId: 'vr_' + uid + '_' + Math.random().toString(36).slice(2, 7), clean: true, keepalive: 20, reconnectPeriod: 2500, connectTimeout: 8000 });
  cli.on('connect', () => { RT.ok = true; RT.fails = 0; cli.subscribe(RT.base + '/#', { qos: 0 }); RT.emit('_state', 'ok'); });
  cli.on('close', () => {
    if (RT.cli !== cli) return; RT.ok = false; RT.emit('_state', 'off');
    if (++RT.fails >= 3) { RT.fails = 0; RT.bi++; cli.end(true); rtConnect(); }        // server pubblico giù: passa al successivo
  });
  cli.on('message', async (t, buf) => {
    if (RT.cli !== cli || buf.length < 13) return;
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, RT.key, buf.slice(12));
      const d = JSON.parse(new TextDecoder().decode(pt));
      if (d.id === uid) return;
      RT.emit(d.type, d, t.slice(RT.base.length + 1));
    } catch {}
  });
}
async function rtPub(sub, obj, retain = false) {
  if (!RT.cli || !RT.ok) return false;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, RT.key, new TextEncoder().encode(JSON.stringify({ id: uid, name: myName(), ts: Date.now(), ...obj }))));
  const buf = new Uint8Array(12 + ct.length); buf.set(iv); buf.set(ct, 12);
  RT.cli.publish(RT.base + '/' + sub, buf, { qos: 0, retain });
  return true;
}
function rtLeave() { try { RT.cli?.end(true); } catch {} RT.cli = null; RT.ok = false; RT.gid = null; }
