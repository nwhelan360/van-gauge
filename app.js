{
const $ = id => document.getElementById(id), C = Core, KEY = 'van-gauge', native = window.VanNative;
// iPhones and iPads report acceleration with the opposite sign from every other phone.
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let st = { units: 'ft', offset: 0, m2: null, trip: C.newTrip() };
try { Object.assign(st, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
for (const old of ['cal', 'mount', 'turn']) delete st[old];
// st.m2 (saved) is how the phone sits in the van; Core.learnFix refines it while driving.
const F = C.newFilter(), EL = C.newElev(), Y = C.newYaw(), L = {};
let demo = false, running = false, ax = null, yaw0 = null, d0 = null, prev = null, fixT = null, speed = 0, fixAt = 0, imuAt = 0,
    samples = 0, hz = 0, gpsMsg = '', baro = false, pending = null, redo = false, told = false, backup = null, toastT, calI, lastText = 0, demoZ = null;
const save = () => { if (!demo) try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const ft = () => st.units === 'ft', len = m => Math.round(ft() ? m*3.28084 : m).toLocaleString();
const text = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };
const clock = () => performance.now()/1000;
const useMount = () => { ax = st.m2 ? C.axes(st.m2) : null; F.ax = st.m2 && st.m2.fok ? ax : null; };
const head = () => C.heading(C.rows(F.q), ax);
const elev = () => demo ? demoZ : C.elevation(EL);
const moving = () => speed > 1.5 && performance.now() - fixAt < 15000;
const scr = () => screen.orientation?.angle ?? window.orientation ?? 0;
useMount();

// ---- Sensors in -----------------------------------------------------------------------------
function sample(t, w, a) { imuAt = performance.now(); samples++; C.imu(F, t, w, a); }
function onMotion(e) {                     // web version
  const g = e.accelerationIncludingGravity, r = e.rotationRate, s = ios ? -1 : 1;
  if (!g || g.x === null) return;
  F.gyro = !!r && r.alpha !== null;
  sample(e.timeStamp/1000, F.gyro ? [r.beta*C.D, r.gamma*C.D, r.alpha*C.D] : [0, 0, 0], [s*g.x, s*g.y, s*g.z]);
}
if (native) {                              // Android app: native code calls these
  window.vanImu = s => { for (let i = 0; i + 6 < s.length; i += 7) sample(s[i], [s[i+1], s[i+2], s[i+3]], [s[i+4], s[i+5], s[i+6]]); };
  window.vanBaro = hPa => { baro = true; C.baro(EL, clock(), hPa); };
  window.vanCaps = c => { F.gyro = c.gyro; };
  window.vanFix = onFix;
  window.vanStatus = m => { gpsMsg = m; };
}
function onFix(p) {
  const c = p.coords, t = p.timestamp, here = { lat: c.latitude, lon: c.longitude }, tm = p.tm ?? t/1000;
  const dtm = fixT === null ? 1 : Math.min(5, Math.max(.2, tm - fixT));
  fixAt = performance.now(); gpsMsg = '';
  if (c.accuracy > 60) { gpsMsg = 'Weak GPS signal'; F.ctx.fresh = false; return; }
  fixT = tm;
  let moved = prev ? C.metres(prev.p, here) : 0;
  const dt = prev ? (t - prev.t)/1000 : 0;
  speed = c.speed ?? (dt > 0 ? moved/dt : 0);
  if (speed < 1 && dt < 30) moved = 0; else prev = { p: here, t };
  if (!prev) prev = { p: here, t };
  if (!moved && speed < 1) prev.t = t;
  C.speedFix(F, tm, speed);
  if (c.altitude !== null && c.altitude !== undefined) C.gpsAlt(EL, clock(), c.altitude, c.altitudeAccuracy, speed);
  const z = C.elevation(EL);
  if (z === null) { gpsMsg = 'No altitude from GPS yet'; st.trip.dist += moved; }
  else C.addPoint(st.trip, z + st.offset, moved, baro ? 3 : 6);
  if (!ax || !F.q) return;
  const m = st.m2;
  if (!(m.lvl && m.fdone)) {
    const h0 = head(), o = C.learnFix(m, L, F, { t: tm, v: speed, z });
    if (o.fwd || o.level) {                // the axes moved a little: keep yaw where it was
      useMount();
      const adj = head() - h0;
      yaw0 += adj; if (Y.d !== null) Y.d = C.wrap(Y.d - adj); if (d0 !== null) d0 = C.wrap(d0 - adj);
    }
    if (o.level) toast(`Mount learned. Pitch moved ${Math.abs(o.level.pitch).toFixed(1)}°, roll ${Math.abs(o.level.roll).toFixed(1)}°.`);
    else if (o.fwd && m.fdone && m.lvl) toast('Mount learned.');
  }
  if (speed > 4 && Number.isFinite(c.heading) && Math.abs(F.yawRate) < .05) C.courseFix(Y, head(), c.heading, dtm);
  if (d0 === null && Y.n >= 5) d0 = Y.d;
}

// ---- Gauges out -----------------------------------------------------------------------------
function pose() {
  if (demo) return demoPose();
  if (!F.q || !ax || performance.now() - imuAt > 2000) return null;
  const R = C.rows(F.q), a = C.attitude(R[2], ax), h = C.heading(R, ax);
  if (yaw0 === null) yaw0 = h;
  return { pitch: a.pitch, roll: a.roll, yaw: C.wrap(h - yaw0 + (Y.d !== null && d0 !== null ? Y.d - d0 : 0)),
    head: Y.d === null ? null : C.wrap(h + Y.d) };
}
function frame(now) {                      // the drawings follow the sensors every frame
  requestAnimationFrame(frame);
  const p = pose();
  if (p) {
    $('pv').setAttribute('transform', `rotate(${(-p.pitch).toFixed(2)} 103 84)`);
    $('rv').setAttribute('transform', `rotate(${p.roll.toFixed(2)} 100 88)`);
    $('yv').setAttribute('transform', `rotate(${p.yaw.toFixed(1)} 100 55)`);
  }
  if (now - lastText > 120) { lastText = now; words(p); }
}
function words(p) {                        // numbers change 8 times a second, so they stay readable
  const now = performance.now(), T = st.trip, u = ft() ? 'ft' : 'm', z = elev();
  if (now - fixAt > 3000) F.ctx.fresh = false;
  text('e', z === null ? '–' : len(z + st.offset)); text('eu', u); text('ku', u);
  text('gps', demo ? 'Made-up drive' : !running ? 'GPS off' : gpsMsg || (!fixAt ? 'Finding GPS' : now - fixAt > 15000 ? 'GPS signal lost'
    : (EL.acc ? `GPS ±${len(EL.acc)} ${u}` : 'GPS on') + (baro ? ' + barometer' : '')));
  const has = T.hi !== null;
  text('up', has ? `${len(T.up)} ${u}` : '–'); text('down', has ? `${len(T.down)} ${u}` : '–'); text('hi', has ? `${len(T.hi)} ${u}` : '–');
  text('dist', (T.dist/(ft() ? 1609.344 : 1000)).toFixed(1) + (ft() ? ' mi' : ' km'));
  $('lvl').disabled = demo || moving();
  if (!told && F.bn && ax && !demo) { told = true; toast('Gyro calibrated while parked.'); }
  $('lvl').className = told || demo ? '' : 'pri';
  const m = st.m2, learning = m && !(m.lvl && m.fdone) && !demo;
  $('ml').hidden = !learning;
  if (learning) text('ml', `Learning the mount: ${Math.round(C.progress(m)*100)}%. Just drive.`);
  if ($('opts').open) diag();
  if (!p) {
    const why = !running ? 'Not started' : !F.q || now - imuAt > 2000 ? 'No motion data' : 'Tap Calibrate';
    for (const i of ['p', 'r', 'y']) { text(i, '–'); text(i + 's', why); }
    return;
  }
  const big = v => Math.abs(v).toFixed(1) + '°', Yw = Math.round(p.yaw);
  text('p', big(p.pitch)); text('ps', Math.abs(p.pitch) < .5 ? 'Level' : `Nose ${p.pitch > 0 ? 'up' : 'down'}, ${Math.abs(Math.tan(p.pitch*C.D)*100).toFixed(0)}% grade`);
  text('r', big(p.roll)); text('rs', Math.abs(p.roll) < .5 ? 'Level' : `Leaning ${p.roll > 0 ? 'right' : 'left'}`);
  text('y', Math.abs(Yw) + '°');
  const way = p.head === null ? '' : ', facing ' + ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((p.head % 360) + 360) % 360/45) % 8];
  text('ys', (Yw === 0 ? 'Straight' : Yw > 0 ? 'Right' : 'Left') + way);
}
function diag() {
  const m = st.m2, drift = C.len(F.b)/C.D;
  text('diag', [
    `Motion sensor: ${!F.q ? 'no data' : F.gyro ? 'gyroscope and accelerometer' : 'accelerometer only, so readings lag'}, ${hz} readings a second`,
    `Gyro drift: ${F.bn ? `${drift.toFixed(2)}° a second, removed (measured ${F.bn} times)` : 'not measured yet'}`,
    `Barometer: ${baro ? 'yes' : 'no, elevation is from GPS alone'}`,
    `Mount: ${!m ? 'not set up' : `forward ${m.fdone ? 'learned' : Math.round(Math.min(1, m.E/600)*100) + '%'}, level ${m.lvl ? 'known' : Math.round(Math.min(1, m.D/2000)*100) + '%'}`}`,
  ].join('\n'));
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
function toast(msg, undo) {
  text('tt', msg); $('undo').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, 7000);
}

// ---- Calibrate: two still seconds measure the gyro's drift and re-centre yaw -----------------
function calibrate() {
  if (!F.q || performance.now() - imuAt > 2000) { toast('No motion data from this phone.'); return; }
  C.startCal(F); bar(0); text('zs', 'Measuring. Keep still.');
  if (!$('zero').open) $('zero').showModal();
  clearInterval(calI); calI = setInterval(calTick, 100);
}
const bar = v => $('zb').style.width = Math.min(100, v*100) + '%';
function calTick() {
  const c = F.cal;
  if (!c) return;
  if (!c.done) { bar(c.n/4); text('zs', moving() ? 'Stop the van first.' : c.moved && !c.n ? 'Hold on, the phone is moving.' : 'Measuring. Keep still.'); return; }
  endCal();
  if (!st.m2 || redo || C.angle(c.up, st.m2.up) > 25) {
    pending = c; text('mn', st.m2 && !redo ? 'The phone sits differently from last time.' : ''); redo = false; $('mount').showModal(); return;
  }
  centre(); told = true;
  const a = C.attitude(c.up, ax), say = (v, x, y) => `${Math.abs(v).toFixed(1)}° ${v > 0 ? x : y}`;
  toast(!st.m2.lvl ? 'Calibrated. Pitch and roll are rough until the mount is learned.'
    : Math.abs(a.pitch) < .5 && Math.abs(a.roll) < .5 ? 'Calibrated. The van is sitting level.'
    : `Calibrated. The van is sitting ${say(a.pitch, 'nose up', 'nose down')}, leaning ${say(a.roll, 'right', 'left')}.`);
}
function endCal() { clearInterval(calI); F.cal = null; $('zero').close(); }
function centre() { yaw0 = head(); d0 = Y.d; }
function setMount(level) {
  st.m2 = C.newMount(pending.up, scr(), level); pending = null; L.h = []; Y.d = null; Y.n = 0;
  useMount(); centre(); told = true; save(); $('mount').close();
  toast(level ? 'Mount saved. It fine-tunes which way is forward as you drive.' : 'Mount saved. It learns what level is as you drive.');
}

// ---- Buttons ----------------------------------------------------------------------------------
async function keepAwake() { try { if (running && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch {} }
function run() {
  running = true; $('start').close(); keepAwake();
  setInterval(chart, 1000); setInterval(save, 10000); setInterval(() => { hz = samples; samples = 0; }, 1000); chart();
}
$('go').onclick = async () => {
  if (native) { native.start(); run(); return; }
  if (!isSecureContext) { text('err', 'Phone sensors only work when this app is opened from an https:// address.'); return; }
  let motion = 'granted';                        // iPhone: must be asked straight from the tap
  try { if (window.DeviceMotionEvent?.requestPermission) motion = await DeviceMotionEvent.requestPermission(); } catch { motion = 'denied'; }
  addEventListener('devicemotion', onMotion);
  if (navigator.geolocation) navigator.geolocation.watchPosition(onFix,
    e => gpsMsg = e.code === 1 ? 'Location access is off' : 'Finding GPS', { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  else gpsMsg = 'No GPS on this device';
  try { screen.orientation.lock('landscape').catch(() => {}); } catch {}
  run();
  if (motion !== 'granted') toast('Motion access was refused. Close and reopen the app to allow it.');
};
let demoS = 0;
const demoSlope = () => 5*Math.sin(demoS/14) + 1.5;
const demoPose = () => ({ pitch: demoSlope(), roll: 2.5*Math.sin(demoS/3), yaw: 40*Math.sin(demoS/9), head: 20 });
$('demo').onclick = () => {
  demo = true; st = { ...st, offset: 0, trip: C.newTrip() }; demoZ = 1850;
  const fix = () => { demoZ += 20*Math.tan(demoSlope()*C.D)*5; C.addPoint(st.trip, demoZ, 100, 3); };
  for (; demoS < 60; demoS += .5) fix();
  setInterval(() => { demoS += .05; }, 50); setInterval(fix, 500);
  run();
};
$('lvl').onclick = calibrate;
$('skip').onclick = endCal;
$('zero').addEventListener('cancel', e => { e.preventDefault(); endCal(); });
$('mlevel').onclick = () => setMount(true);
$('mlearn').onclick = () => setMount(false);
$('mcancel').onclick = () => { pending = null; $('mount').close(); };
$('remount').onclick = () => { $('opts').close(); redo = true; calibrate(); };
$('yz').onclick = () => { if (ax && F.q) centre(); };
$('trip').onclick = () => { backup = st.trip; st.trip = C.newTrip(); save(); chart(); toast('New trip started', true); };
$('undo').onclick = () => { if (backup) st.trip = backup; backup = null; save(); chart(); $('toast').hidden = true; };
$('set').onclick = () => { $('units').value = st.units; $('known').value = ''; $('known').disabled = elev() === null; $('remount').disabled = demo || moving(); diag(); $('opts').showModal(); };
$('units').onchange = () => { st.units = $('units').value; save(); };
const shift = o => { const d = o - st.offset; st.offset = o; const T = st.trip;   // move the saved trip too
  T.pts.forEach(p => p[1] += d); if (T.hi !== null) { T.hi += d; T.ref += d; } save(); chart(); };
$('clr').onclick = () => { shift(0); $('known').value = ''; };
$('done').onclick = () => { const v = $('known').value, z = elev(); if (v !== '' && z !== null && Number.isFinite(+v)) shift((ft() ? v/3.28084 : +v) - z); $('opts').close(); };
$('start').addEventListener('cancel', e => e.preventDefault());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { if (running) save(); } else keepAwake(); });
addEventListener('resize', chart);
requestAnimationFrame(frame); $('start').showModal();
if (!native && 'serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
}
