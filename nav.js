/* VICE RIDE — navigatore al neon
   Mappa: MapLibre + OpenFreeMap (OpenStreetMap) · Ricerca: Photon · Percorso: Valhalla (profilo moto, istruzioni in italiano) */
'use strict';

const NAV = {
  map: null, me: null, route: null, cum: [], idx: 0, man: 0, off: 0, lastReroute: 0,
  dest: null, stops: [], watch: null, follow: true, muted: !store.get('voiceNav', false), said: {}, pos: null, heading: 0, recording: false
};
const PHOTON = 'https://photon.komoot.io/api/';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';

/* ── stile della mappa: Miami di notte ─────────────────── */
function viceStyle() {
  const road = ['match', ['get', 'class'],
    'motorway', '#ff5fa2', 'trunk', '#ff7ab8', 'primary', '#ffd166', 'secondary', '#c9a6ff', 'tertiary', '#8b5cf6',
    'minor', '#5a3f96', 'service', '#46307a', '#46307a'];
  const width = (k = 1) => ['interpolate', ['exponential', 1.6], ['zoom'], 8,
    ['match', ['get', 'class'], 'motorway', 1.6 * k, 'trunk', 1.4 * k, 'primary', 1.2 * k, 'secondary', .9 * k, .5 * k], 16,
    ['match', ['get', 'class'], 'motorway', 12 * k, 'trunk', 11 * k, 'primary', 10 * k, 'secondary', 9 * k, 'tertiary', 8 * k, 6 * k], 19,
    ['match', ['get', 'class'], 'motorway', 28 * k, 'trunk', 26 * k, 'primary', 24 * k, 'secondary', 22 * k, 20 * k]];
  const roadFilter = ['all', ['!=', ['get', 'brunnel'], 'tunnel'], ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'], true, false]];
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#140b2a' } },
      { id: 'landcover', type: 'fill', source: 'omt', 'source-layer': 'landcover', paint: { 'fill-color': '#1a0f36', 'fill-opacity': .7 } },
      { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': '#1b1440' } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': '#211a5c' } },
      { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', paint: { 'line-color': '#2a2170', 'line-width': 1.2 } },
      { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#2a1652', 'fill-outline-color': '#4b2a85', 'fill-opacity': .8 } },
      { id: 'road-glow', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: roadFilter,
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': road, 'line-width': width(2.6), 'line-blur': width(1.2), 'line-opacity': .35 } },
      { id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: roadFilter,
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': road, 'line-width': width() } },
      { id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#2de2e6', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 10, 17, 34], 'line-blur': 12, 'line-opacity': .55 } },
      { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#2de2e6', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 17, 12] } },
      { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 13,
        layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:it'], ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 13 },
        paint: { 'text-color': '#f3e8ff', 'text-halo-color': '#140b2a', 'text-halo-width': 2 } },
      { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place', filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'suburb'], true, false],
        layout: { 'text-field': ['coalesce', ['get', 'name:it'], ['get', 'name']], 'text-font': ['Noto Sans Bold'], 'text-transform': 'uppercase', 'text-letter-spacing': .15,
          'text-size': ['match', ['get', 'class'], 'city', 18, 'town', 15, 12] },
        paint: { 'text-color': '#2de2e6', 'text-halo-color': '#140b2a', 'text-halo-width': 2 } },
      { id: 'dest', type: 'circle', source: 'dest', paint: { 'circle-radius': 11, 'circle-color': '#ff5fa2', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } }
    ]
  };
}

function initMap(center) {
  if (NAV.map) return NAV.map;
  const st = viceStyle();
  st.sources.route = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  st.sources.dest = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  const m = new maplibregl.Map({ container: 'map', style: st, center: [center.lon, center.lat], zoom: 15, pitch: 55, attributionControl: false });
  m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap · OpenFreeMap · Valhalla · civici Esri' }), 'bottom-left');
  const el = document.createElement('div'); el.className = 'me';
  el.innerHTML = '<svg viewBox="0 0 40 40"><path d="M20 3 L33 35 L20 27 L7 35 Z" fill="#ff5fa2" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>';
  NAV.me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([center.lon, center.lat]).addTo(m);
  m.on('dragstart', () => { NAV.follow = false; });
  NAV.map = m; return m;
}

/* ── geometria ─────────────────────────────────────────── */
function decode6(str) {
  let i = 0, lat = 0, lon = 0; const out = [];
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, sh = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
      const d = r & 1 ? ~(r >> 1) : r >> 1; if (k === 0) lat += d; else lon += d;
    }
    out.push([lat / 1e6, lon / 1e6]);
  }
  return out;
}
function segProj(p, a, b) {          // proiezione di p sul segmento ab (metri, approssimazione locale)
  const k = Math.cos(p.lat * D2R), ax = (a[1] - p.lon) * k * 111320, ay = (a[0] - p.lat) * 110540,
    bx = (b[1] - p.lon) * k * 111320, by = (b[0] - p.lat) * 110540, dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) || 1)));
  return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
}

/* ── ricerca ───────────────────────────────────────────── */
let qTimer = null;
function lineOf(f) {
  const p = f.properties, a = [p.name, p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.city || p.town || p.village, p.state].filter(Boolean);
  return { title: a[0] || '?', sub: a.slice(1).join(', ') };
}
/* indirizzi con numero civico: in Italia OpenStreetMap ne ha pochi, quindi per i civici
   si chiede anche al geocodificatore mondiale di Esri (ArcGIS), che ha i numeri civici puntuali */
const ESRI = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';
async function civici(q, near) {
  try {
    const r = await fetch(`${ESRI}?f=json&forStorage=false&maxLocations=5&countryCode=ITA&outFields=Addr_type,StAddr,City,Region,Postal&SingleLine=${encodeURIComponent(q)}`);
    const C = ((await r.json()).candidates || []).filter(c => c.score >= 85 && /PointAddress|StreetAddress|Subaddress/.test(c.attributes.Addr_type));
    const d = c => hav(near, { lat: c.location.y, lon: c.location.x });
    return C.sort((a, b) => (b.score - a.score) || (d(a) - d(b)))
      .map(c => ({ geometry: { coordinates: [c.location.x, c.location.y] }, properties: { name: c.attributes.StAddr || c.address.split(',')[0], city: [c.attributes.Postal, c.attributes.City].filter(Boolean).join(' '), state: '📍 civico' } }));
  } catch { return []; }
}
async function search(q) {
  const near = NAV.pos || store.get('park', null) || { lat: 41.0856, lon: 14.2563 };
  const num = (q.replace(/^\s*\d+/, '').match(/(?:^|[\s,])(\d+)\s*[a-zA-Z]?(?:\/\w+)?(?=[\s,]|$)/) || [])[1];   // numero civico (non all'inizio: "4 Novembre")
  const [ph, es] = await Promise.all([
    fetch(`${PHOTON}?q=${encodeURIComponent(q)}&limit=7&lat=${near.lat}&lon=${near.lon}`).then(r => r.json()).then(j => j.features || []).catch(() => []),
    num ? civici(q, near) : Promise.resolve([])]);
  // punteggio: civico giusto + città scritta nella ricerca vincono su tutto
  const ql = q.toLowerCase(), cityOf = f => (f.properties.city || f.properties.town || f.properties.village || f.properties.locality || '').toLowerCase().replace(/^\d+\s+/, '');
  const score = (f, i) => (num && parseInt(f.properties.housenumber || (f.properties.state === '📍 civico' && (f.properties.name.match(/(\d+)\s*\w?$/) || [])[1])) === +num ? 4 : 0)
    + (cityOf(f) && ql.includes(cityOf(f)) ? 3 : 0) + (f.properties.state === '📍 civico' ? 1 : 0) - i * 0.01
    - Math.min(hav(near, { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }) / 1000, 300) / 60;   // i luoghi lontani scendono
  const all = [...es, ...ph].map((f, i) => ({ f, s: score(f, i) })).sort((a, b) => b.s - a.s).map(x => x.f);
  return all.filter((f, i) => !all.slice(0, i).some(g => hav({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }, { lat: g.geometry.coordinates[1], lon: g.geometry.coordinates[0] }) < 25)).slice(0, 9);
}
function paintResults(list) {
  const R = store.get('navRecent', []);
  const items = list.length ? list.map(f => ({ ...lineOf(f), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }))
    : R.map(r => ({ ...r, sub: '🕘 ' + (r.sub || 'recente') }));
  $('results').innerHTML = items.map((it, i) => `<div class="item" data-i="${i}"><span>${it.title}<small>${it.sub || ''}</small></span><b><button class="res-home" data-h="${i}">🏠</button> ▶</b></div>`).join('');
  $('results').querySelectorAll('[data-h]').forEach(b => b.onclick = ev => { ev.stopPropagation(); const it = items[+b.dataset.h];
    store.set('home', { title: 'Casa', sub: [it.title, it.sub.replace(/^🕘 /, '')].filter(Boolean).join(', '), lat: it.lat, lon: it.lon }); paintHome(); bell(1320, 0, .3); toast('🏠 Casa impostata: ' + it.title, 3000); });
  $('results').querySelectorAll('[data-i]').forEach(e => e.onclick = () => { const it = items[+e.dataset.i]; startNav({ title: it.title, sub: it.sub.replace(/^🕘 /, ''), lat: it.lat, lon: it.lon }); });
}
$('q').oninput = () => { clearTimeout(qTimer); const q = $('q').value.trim(); if (q.length < 3) { paintResults([]); return; }
  qTimer = setTimeout(() => search(q).then(paintResults).catch(() => toast('Ricerca non disponibile')), 350); };
function paintOpts() { $('btnPano').classList.toggle('on', store.get('pano', false)); $('btnNoHw').classList.toggle('on', store.get('noHw', false)); }
$('btnPano').onclick = () => { store.set('pano', !store.get('pano', false)); paintOpts(); blip(); };
$('btnNoHw').onclick = () => { store.set('noHw', !store.get('noHw', false)); paintOpts(); blip(); };
function paintHome() { const h = store.get('home', null); $('homeInfo').innerHTML = h ? `🏠 Casa: <b>${h.sub || 'posizione salvata'}</b> · <button class="link" id="homeReset">cambia</button>` : '🏠 Casa non impostata: cerca il tuo indirizzo e tocca 🏠 accanto al risultato';
  const b = $('homeReset'); if (b) b.onclick = () => { store.set('home', null); paintHome(); $('q').focus(); toast('Cerca il tuo indirizzo e tocca 🏠 accanto al risultato giusto', 4000); }; }
$('btnHome').onclick = () => {
  const h = store.get('home', null);
  if (h) startNav(h); else { toast('Cerca il tuo indirizzo e tocca 🏠 accanto al risultato giusto', 4000); $('q').focus(); }
};
$('btnNav').onclick = () => { blip(); paintOpts(); paintHome(); $('q').value = ''; paintResults([]); show('search'); setTimeout(() => $('q').focus(), 200); };

/* ── percorso ──────────────────────────────────────────── */
async function getRoute(from, to) {
  const pano = store.get('pano', false), noHw = store.get('noHw', false);
  const body = {
    locations: [{ lat: from.lat, lon: from.lon, heading: Math.round(NAV.heading), heading_tolerance: 60 },
      ...NAV.stops.map(s => ({ lat: s.lat, lon: s.lon, type: 'break' })), { lat: to.lat, lon: to.lon }],
    costing: 'motorcycle',
    costing_options: { motorcycle: { use_highways: noHw ? 0 : pano ? 0.15 : 1, use_tolls: pano || noHw ? 0.1 : 0.5, use_trails: 0, use_ferry: 0.2, shortest: false } },
    directions_options: { units: 'kilometers', language: 'it-IT' }
  };
  const r = await fetch(`${VALHALLA}?json=${encodeURIComponent(JSON.stringify(body))}`);
  if (!r.ok) throw new Error('percorso non trovato');
  const trip = (await r.json()).trip, pts = [], man = [];
  trip.legs.forEach((leg, li) => {
    const lp = decode6(leg.shape), off = pts.length ? pts.length - 1 : 0;
    pts.push(...(pts.length ? lp.slice(1) : lp));
    leg.maneuvers.forEach(m => {
      const last = li < trip.legs.length - 1 && [4, 5, 6].includes(m.type);
      man.push({ ...m, begin_shape_index: m.begin_shape_index + off, stop: last,
        instruction: last ? `Tappa: ${NAV.stops[li]?.title || 'tappa'}` : m.instruction });
    });
  });
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: pts[i][0], lon: pts[i][1] }));
  return { pts, cum, man, total: cum[cum.length - 1], time: trip.summary.time };
}
function drawRoute2() {
  const m = NAV.map; if (!m || !NAV.route) return;
  const put = () => {
    m.getSource('route').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: NAV.route.pts.map(p => [p[1], p[0]]) } });
    m.getSource('dest').setData({ type: 'FeatureCollection', features: [NAV.dest, ...NAV.stops].map(d => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lon, d.lat] } })) });
  };
  m.isStyleLoaded() ? put() : m.once('load', put);
}
async function routeFrom(pos, quiet) {
  try {
    NAV.route = await getRoute(pos, NAV.dest); NAV.idx = 0; NAV.man = 0; NAV.said = {}; NAV.off = 0;
    drawRoute2(); updateNav(pos);
    if (!NAV.muted) { if (!quiet) speak(`Percorso calcolato: ${(NAV.route.total / 1000).toFixed(1)} chilometri verso ${NAV.dest.title}.`); else speak('Percorso ricalcolato.'); }
    else if (quiet) toast('↻ Percorso ricalcolato');
    if (typeof onRouteReady === 'function') onRouteReady();
  } catch (e) { toast('Percorso non disponibile: ' + e.message); $('navInstr').textContent = 'Percorso non disponibile, riprovo…'; }
}

const ARROW = { 0: '↑', 1: '↑', 2: '↗', 3: '↖', 4: '🏁', 5: '🏁', 6: '🏁', 7: '↑', 8: '↑', 9: '↗', 10: '→', 11: '↘', 12: '↻', 13: '↺', 14: '↙', 15: '←', 16: '↖',
  17: '↑', 18: '↗', 19: '↖', 20: '↗', 21: '↖', 22: '↑', 23: '↗', 24: '↖', 25: '⤴', 26: '⟳', 27: '⟳', 28: '⛴', 29: '⛴' };
const fmtD = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : (m >= 100 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10)) + ' m';

/* aggiornamento a ogni posizione */
function updateNav(pos) {
  const R = NAV.route; if (!R) return;
  // aggancio al percorso
  let best = { d: Infinity, i: NAV.idx, t: 0 };
  for (let i = Math.max(0, NAV.idx - 3); i < Math.min(R.pts.length - 1, NAV.idx + 120); i++) {
    const s = segProj(pos, R.pts[i], R.pts[i + 1]); if (s.d < best.d) best = { d: s.d, i, t: s.t };
  }
  NAV.idx = best.i;
  const along = R.cum[best.i] + (R.cum[best.i + 1] - R.cum[best.i]) * best.t;
  // fuori percorso → ricalcolo
  if (best.d > 45) NAV.off++; else NAV.off = 0;
  if (NAV.off >= 3 && Date.now() - NAV.lastReroute > 12000) { NAV.lastReroute = Date.now(); NAV.off = 0; routeFrom(pos, true); return; }
  // manovra successiva
  while (NAV.man < R.man.length - 1 && R.cum[R.man[NAV.man].begin_shape_index] <= along + 5) NAV.man++;
  const M = R.man[NAV.man], dist = Math.max(0, R.cum[M.begin_shape_index] - along);
  $('navArrow').textContent = ARROW[M.type] || '↑';
  $('navDist').textContent = fmtD(dist);
  $('navInstr').textContent = M.street_names?.length ? `${M.instruction}` : M.instruction;
  const N2 = R.man[NAV.man + 1];
  $('navNext').style.display = N2 && dist < 400 ? 'block' : 'none';
  if (N2) $('navNext').textContent = `poi ${ARROW[N2.type] || '↑'} ${N2.street_names?.[0] || ''}`;
  // arrivo e tempo
  const left = R.total - along, frac = R.total ? left / R.total : 0, eta = new Date(Date.now() + R.time * frac * 1000);
  $('navEta').textContent = `${pad(eta.getHours())}:${pad(eta.getMinutes())}`;
  $('navLeft').textContent = fmtD(left);
  // voce: avviso anticipato e istruzione al momento giusto
  const v = Math.max(NAV.speed || 0, 8), early = Math.max(250, v * 18), late = Math.max(45, v * 5);
  const key = NAV.man;
  if (!NAV.muted && M.type !== 4 && M.type !== 5 && M.type !== 6) {
    if (dist < early && dist > late * 2 && !NAV.said[key + 'a'] && M.verbal_transition_alert_instruction) { NAV.said[key + 'a'] = 1; speak(`Tra ${fmtD(dist).replace(' m', ' metri').replace(' km', ' chilometri')}, ${M.verbal_transition_alert_instruction}`); }
    if (dist <= late && !NAV.said[key + 'p']) { NAV.said[key + 'p'] = 1; speak(M.verbal_pre_transition_instruction || M.instruction); }
  }
  if (NAV.stops.length && hav(pos, NAV.stops[0]) < 45) {
    const s0 = NAV.stops.shift(); toast(`📍 Tappa raggiunta: ${s0.title}`, 3500); bell(1320, 0, .3); bell(1760, .12, .4);
    if (!NAV.muted) speak(`Tappa raggiunta: ${s0.title}.`);
  }
  if (left < 30 && !NAV.said.arr) { NAV.said.arr = 1; if (!NAV.muted) speak(`Sei arrivato: ${NAV.dest.title}.`); fanfare(); $('navInstr').textContent = 'Sei arrivato ♥'; $('navArrow').textContent = '🏁'; }
}

function onNavPos(p) {
  const c = p.coords; if (c.accuracy > 60) return;
  const pos = { lat: c.latitude, lon: c.longitude };
  if (NAV.pos) { const d = hav(NAV.pos, pos); if (d > 3) NAV.heading = c.heading != null && c.heading >= 0 && (c.speed || 0) > 1.5 ? c.heading : bearing(NAV.pos, pos); }
  NAV.speed = c.speed != null && c.speed >= 0 ? c.speed : 0;
  NAV.pos = pos;
  const kmh = Math.round(NAV.speed * 3.6); $('navSpd').textContent = kmh;
  document.body.classList.toggle('moving', kmh > 5);
  if (NAV.recording) onPos(p);
  if (typeof onNavTick === 'function') onNavTick(pos, kmh);                       // registra anche il giro (statistiche, cartolina)
  const m = initMap(pos);
  NAV.me.setLngLat([pos.lon, pos.lat]).setRotation(NAV.heading);
  if (NAV.follow) m.easeTo({ center: [pos.lon, pos.lat], bearing: NAV.heading, zoom: kmh > 90 ? 14.2 : kmh > 50 ? 15 : 16, pitch: 55, duration: 900, offset: [0, 120] });
  if (!NAV.route && !NAV.busy) { NAV.busy = true; routeFrom(pos).finally(() => { NAV.busy = false; }); }
  else updateNav(pos);
}

function navActive() { return NAV.watch != null; }
/* nuova destinazione o tappa mentre si naviga (co-pilota, gruppo) */
function navSetDest(dest) { if (!navActive()) return startNav(dest); NAV.dest = dest; NAV.stops = []; if (NAV.pos) routeFrom(NAV.pos, true); }
function navAddStop(stop) { if (!navActive()) return false; NAV.stops.push(stop); if (NAV.pos) routeFrom(NAV.pos, true); return true; }
async function startNav(dest) {
  NAV.dest = dest; NAV.stops = []; NAV.route = null; NAV.pos = null; NAV.follow = true; NAV.said = {};
  const R = [dest, ...store.get('navRecent', []).filter(r => r.title !== dest.title)].slice(0, 8); store.set('navRecent', R);
  audio(); jingle(); await askSensors();
  show('nav'); $('navInstr').textContent = 'Cerco il GPS…'; $('navDist').textContent = '—';
  setTimeout(() => NAV.map?.resize(), 100);
  if (NAV.watch != null) navigator.geolocation.clearWatch(NAV.watch);
  NAV.watch = navigator.geolocation.watchPosition(onNavPos, () => toast('GPS non disponibile'), { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
  // registra il giro insieme alla navigazione (se non è già in corso)
  if (!ride) { ride = newRide(); gyro.base = null; NAV.recording = true; $('navRec').classList.add('on'); }
}
function endNav() {
  if (NAV.watch != null) navigator.geolocation.clearWatch(NAV.watch); NAV.watch = null;
  speechSynthesis.cancel(); NAV.route = null; document.body.classList.remove('moving');
  if (NAV.map) { NAV.map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] }); }
  if (NAV.recording && ride && ride.dist > 200) { NAV.recording = false; $('navRec').classList.remove('on'); stopRide(); return; }
  if (NAV.recording) { ride = null; NAV.recording = false; $('navRec').classList.remove('on'); show('menu'); }
  else show(ride ? 'ride' : 'menu');            // un giro avviato dal cruscotto continua
}

/* pulsanti */
$('navMute').textContent = NAV.muted ? '🔇' : '🔊';
$('navMute').onclick = () => { NAV.muted = !NAV.muted; store.set('voiceNav', !NAV.muted); $('navMute').textContent = NAV.muted ? '🔇' : '🔊';
  toast(NAV.muted ? '🔇 Indicazioni vocali spente' : '🔊 Indicazioni vocali accese'); if (NAV.muted) speechSynthesis.cancel(); };
$('navOver').onclick = () => {
  if (!NAV.route || !NAV.map) return;
  NAV.follow = !NAV.follow;
  if (!NAV.follow) { const b = new maplibregl.LngLatBounds(); NAV.route.pts.forEach(p => b.extend([p[1], p[0]])); NAV.map.fitBounds(b, { padding: 80, pitch: 0, bearing: 0, duration: 900 }); }
};
$('navRec').onclick = () => toast(NAV.recording ? '⏺ Il giro si sta registrando: a fine navigazione vedrai MISSIONE COMPIUTA' : 'Registrazione già attiva sul cruscotto');
$('navEnd').onclick = () => { if (document.body.classList.contains('moving')) { toast('Da fermo: tieni premuto ✕ per chiudere'); return; } endNav(); };

/* destinazione dalla co-pilota → navigazione dentro VICE RIDE */
async function geocodeText(t) {
  const f = (await search(t))[0]; if (!f) throw new Error('luogo non trovato');
  const l = lineOf(f); return { title: l.title, sub: l.sub, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
}
$('coGo').onclick = async () => {
  $('coCard').classList.remove('on'); if (!coDestNow) return;
  try { const d = await geocodeText(coDestNow); startNav(d); }
  catch { toast('Non trovo il luogo: apro Google Maps'); openNav(coDestNow); }
};
