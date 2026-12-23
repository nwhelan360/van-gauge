{
const $ = id => document.getElementById(id), C = Core, KEY = 'van-gauge';
let st = { units: 'ft', offset: 0, turn: 0, mount: null, trip: C.newTrip() };
try { Object.assign(st, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
// st.mount (saved) is how the phone sits in the van. Pitch and roll are always measured from
// true gravity against it. cal is live only once Calibrate has been pressed this launch.
let cal = null, mode = 'daily', first = null;
let demo = false, up = null, mat = null, buf = [], zeroing = false, hidAt = 0, zeroT = 0, yaw0 = null, k = null, prev = null, speed = 0, course = null, fixAt = 0, gpsMsg = '', lock = null, running = false, backup = null, toastT;
const save = () => { if (!demo) try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const ft = () => st.units === 'ft', len = m => Math.round(ft() ? m*3.28084 : m).toLocaleString();
const text = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };

function onOrient(e) {
  if (e.beta !== null && e.gamma !== null) mat = C.matrix(e.alpha || 0, e.beta, e.gamma);
}
// Runs on a clock, because some phones send no events while they are perfectly still.
function tick() {
  if (!mat) { if (zeroing && performance.now() - zeroT > 4000) text('zs', 'No motion data from this phone. Check that motion access is allowed.'); return; }
  up = C.unit(mat[2].map((v, i) => up ? up[i] + .13*(v - up[i]) : v));           // smooth road buzz
  if (!zeroing) return;
  if (moving()) { buf = []; bar(0); text('zs', 'Stop the van first.'); return; }
  buf.push([mat[2], mat]);
  const mean = C.still(buf);
  if (!mean) { buf = []; bar(0); text('zs', 'Hold on, the phone is moving.'); return; }
  bar(buf.length/60); if (buf.length > 8) text('zs', 'Measuring. Keep still.');
  if (buf.length < 60) return;                                                   // 3 seconds
  finish(mean);
}
const scr = () => screen.orientation?.angle ?? window.orientation ?? 0;
const axes = () => C.calibrate(st.mount.up, st.mount.ang, st.turn);
function finish(mean) {
  if (mode === 'a') {
    first = { up: mean, h: C.heading(mat, C.calibrate(mean, scr(), st.turn)) };
    endZero(); step2(); return;
  }
  if (mode === 'b') {
    const h = C.heading(mat, C.calibrate(mean, scr(), st.turn));
    if (Math.abs(C.wrap(h - first.h)) < 140) { endZero(); step2('The van doesn\'t seem to have turned around yet.'); return; }
    st.mount = { up: C.bothWays(first.up, mean), ang: scr() };
  }
  if (mode === 'level') st.mount = { up: mean, ang: scr() };
  if (C.angle(mean, st.mount.up) > 20) { endZero(); setup('The phone sits differently from last time, so set up the mount again.'); return; }
  first = null; cal = axes(); up = mean; yaw0 = C.heading(mat, cal); save(); endZero();
  const { pitch, roll } = C.attitude(mean, cal), say = (v, a, b) => `${Math.abs(v).toFixed(1)}° ${v > 0 ? a : b}`;
  toast(Math.abs(pitch) < .5 && Math.abs(roll) < .5 ? 'Calibrated. The van is sitting level.'
    : `Calibrated. The van is sitting ${say(pitch, 'nose up', 'nose down')}, leaning ${say(roll, 'right', 'left')}.`);
}
function setup(note) { first = null; mountText(note, false); }
function step2(note) { mountText(note, true); }
function mountText(note, second) {
  $('m1').hidden = second; $('m2').hidden = !second; text('mn', note || '');
  if (!$('mount').open) $('mount').showModal();
}
const bar = v => $('zb').style.width = Math.min(100, v*100) + '%';
const moving = () => speed > 1.5 && performance.now() - fixAt < 15000;
function zero(m) {
  mode = m; $('mount').close(); zeroing = true; buf = []; bar(0); zeroT = performance.now();
  text('zs', 'Waiting for the motion sensor.'); text('skip', 'Cancel');
  if (!$('zero').open) $('zero').showModal();
}
function endZero() { zeroing = false; $('zero').close(); draw(); }
function onFix(p) {
  const c = p.coords, t = p.timestamp, here = { lat: c.latitude, lon: c.longitude };
  fixAt = performance.now(); gpsMsg = '';
  if (c.accuracy > 60) { gpsMsg = 'Weak GPS signal'; return; }
  let moved = prev ? C.metres(prev.p, here) : 0;
  const dt = prev ? (t - prev.t)/1000 : 0;
  speed = c.speed ?? (dt > 0 ? moved/dt : 0);
  course = speed > 2 && Number.isFinite(c.heading) ? c.heading : null;
  if (speed < 1 && dt < 30) moved = 0; else prev = { p: here, t };
  if (!prev) prev = { p: here, t };
  if (!moved && speed < 1) prev.t = t;
  if (c.altitude === null || c.altitude === undefined) { gpsMsg = 'No altitude from GPS yet'; st.trip.dist += moved; return; }
  k = C.filter(k, c.altitude, c.altitudeAccuracy, t);
  k.acc = c.altitudeAccuracy;
  C.addPoint(st.trip, k.x + st.offset, moved);
}
function draw() {
  const now = performance.now(), T = st.trip, u = ft() ? 'ft' : 'm';
  text('e', k ? len(k.x + st.offset) : '–'); text('eu', u); text('ku', u);
  text('gps', demo ? 'Made-up drive' : !running ? 'GPS off' : gpsMsg || (!fixAt ? 'Finding GPS' : now - fixAt > 15000 ? 'GPS signal lost' : k && k.acc ? `GPS ±${len(k.acc)} ${u}` : 'GPS on'));
  const has = T.hi !== null;
  text('up', has ? `${len(T.up)} ${u}` : '–'); text('down', has ? `${len(T.down)} ${u}` : '–'); text('hi', has ? `${len(T.hi)} ${u}` : '–');
  text('dist', (T.dist/(ft() ? 1609.344 : 1000)).toFixed(1) + (ft() ? ' mi' : ' km'));
  $('lvl').disabled = demo || moving();
  if (!up || !cal) {
    const m = !running ? 'Not started' : !up ? 'No motion data' : 'Tap Calibrate';
    for (const i of ['p','r','y']) { text(i, '–'); text(i + 's', m); }
    return;
  }
  const { pitch, roll } = C.attitude(up, cal), yaw = C.wrap(C.heading(mat, cal) - yaw0);
  const big = v => Math.abs(v).toFixed(1) + '°', P = Math.abs(pitch) < .5, R = Math.abs(roll) < .5, Y = Math.round(yaw);
  text('p', big(pitch)); text('ps', P ? 'Level' : `Nose ${pitch > 0 ? 'up' : 'down'}, ${Math.abs(Math.tan(pitch*C.D)*100).toFixed(0)}% grade`);
  text('r', big(roll)); text('rs', R ? 'Level' : `Leaning ${roll > 0 ? 'right' : 'left'}`);
  text('y', Math.abs(Y) + '°');
  const way = course === null ? '' : ', going ' + ['N','NE','E','SE','S','SW','W','NW'][Math.round(course/45) % 8];
  text('ys', (Y === 0 ? 'Straight' : Y > 0 ? 'Right' : 'Left') + way);
  $('pv').setAttribute('transform', `rotate(${-pitch} 103 84)`);
  $('rv').setAttribute('transform', `rotate(${roll} 100 88)`);
  $('yv').setAttribute('transform', `rotate(${yaw} 100 55)`);
}
function chart() {
  const s = $('chart'), w = s.clientWidth, h = s.clientHeight, p = st.trip.pts;
  if (!w || !h || p.length < 2) { s.textContent = ''; return; }
  let lo = Infinity, hi = -Infinity; for (const q of p) { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); }
  const span = Math.max(30, hi - lo), x0 = p[0][0], dx = p[p.length-1][0] - x0 || 1;
  const d = p.map(q => `L${((q[0]-x0)/dx*w).toFixed(1)} ${(h - 6 - (q[1]-lo)/span*(h-12)).toFixed(1)}`).join('');
  const path = s.firstChild || s.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
  path.setAttribute('d', `M0 ${h}${d}L${w} ${h}Z`);
}
async function keepAwake() {
  try { if (running && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen'); } catch {}
}
function toast(msg, undo) {
  text('tt', msg); $('undo').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, 7000);
}
function run() {
  running = true; $('start').close(); keepAwake();
  setInterval(tick, 50); setInterval(draw, 100); setInterval(chart, 1000); setInterval(save, 10000); draw(); chart();
}
// In the Android app, native code calls these with the phone's own sensor readings.
const native = window.VanNative;
if (native) {
  window.vanMotion = m => { mat = m; };
  window.vanFix = onFix;
  window.vanStatus = m => { gpsMsg = m; };
}
$('go').onclick = async () => {
  if (native) { native.start(); run(); return; }
  if (!isSecureContext) { text('err', 'Phone sensors only work when this app is opened from an https:// address.'); return; }
  let motion = 'granted';                        // iPhone: must be asked straight from the tap
  try { if (window.DeviceOrientationEvent?.requestPermission) motion = await DeviceOrientationEvent.requestPermission(); } catch { motion = 'denied'; }
  addEventListener('deviceorientation', onOrient);
  if (navigator.geolocation) navigator.geolocation.watchPosition(onFix,
    e => gpsMsg = e.code === 1 ? 'Location access is off' : 'Finding GPS', { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  else gpsMsg = 'No GPS on this device';
  try { screen.orientation.lock('landscape').catch(() => {}); } catch {}
  run();
  if (motion !== 'granted') toast('Motion access was refused. Close and reopen the app to allow it.');
};
$('demo').onclick = () => {
  demo = true; st = { ...st, offset: 0, trip: C.newTrip() };
  let s = 0, lat = 39.6, t = Date.now(), alt = 1850;
  const pose = p => ({ alpha: -40*Math.sin(s/9), beta: 72 + p, gamma: 2.5*Math.sin(s/3) });
  onOrient({ alpha: 0, beta: 72, gamma: 0 }); tick(); cal = C.calibrate(up, 0, 0); yaw0 = 0;
  const slope = () => 5*Math.sin(s/14) + 1.5;
  const fix = () => { alt += 20*Math.tan(slope()*C.D)*5; lat += 100/111195; t += 5000;
    onFix({ timestamp: t, coords: { latitude: lat, longitude: -106, accuracy: 5, altitude: alt, altitudeAccuracy: 4, speed: 20, heading: 20 } }); };
  for (; s < 60; s += .5) fix();
  setInterval(() => { s += .05; onOrient(pose(slope())); }, 50); setInterval(fix, 500);
  run();
};
$('lvl').onclick = () => st.mount ? zero('daily') : setup();
$('mlevel').onclick = () => zero('level');
$('mboth').onclick = () => zero('a');
$('msecond').onclick = () => zero('b');
$('mcancel').onclick = () => $('mount').close();
$('remount').onclick = () => { $('opts').close(); setup(); };
$('skip').onclick = endZero;
$('zero').addEventListener('cancel', e => { e.preventDefault(); endZero(); });
$('yz').onclick = () => { if (cal && mat) yaw0 = C.heading(mat, cal); };
$('trip').onclick = () => { backup = st.trip; st.trip = C.newTrip(); save(); chart(); toast('New trip started', true); };
$('undo').onclick = () => { if (backup) st.trip = backup; backup = null; save(); chart(); $('toast').hidden = true; };
for (const v of [-45,-30,-20,-10,0,10,20,30,45]) $('turn').add(new Option(v ? `${Math.abs(v)}° ${v > 0 ? 'to the left' : 'to the right'}` : 'Faces straight back', v));
$('set').onclick = () => { $('units').value = st.units; $('turn').value = st.turn; $('known').value = ''; $('known').disabled = !k; $('remount').disabled = demo || moving(); $('opts').showModal(); };
$('units').onchange = () => { st.units = $('units').value; save(); draw(); };
$('turn').onchange = () => { st.turn = +$('turn').value; if (cal && !demo) { const d = cal; cal = axes(); yaw0 += C.heading(mat, cal) - C.heading(mat, d); } save(); };
const shift = o => { const d = o - st.offset; st.offset = o; const T = st.trip;   // move the saved trip too
  T.pts.forEach(p => p[1] += d); if (T.hi !== null) { T.hi += d; T.ref += d; } save(); draw(); chart(); };
$('clr').onclick = () => { shift(0); $('known').value = ''; };
$('done').onclick = () => { const v = $('known').value; if (v !== '' && k && Number.isFinite(+v)) shift((ft() ? v/3.28084 : +v) - k.x); $('opts').close(); };
$('start').addEventListener('cancel', e => e.preventDefault());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { hidAt = Date.now(); if (running) save(); }
  else { keepAwake(); if (running && !demo && mat && Date.now() - hidAt > 600000) toast('Tap Calibrate next time you are stopped.'); } });   // back after 10 min
addEventListener('resize', chart);
draw(); $('start').showModal();
if (!native && 'serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
}
