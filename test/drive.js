// Simulated drive: checks the sensor fusion against a van whose true attitude is known.
// Run with: node test/drive.js
const C = require('../core.js'), A = require('assert');
const D = Math.PI/180, G = C.G;
const mul = (a, b) => a.map(r => b[0].map((_, j) => r.reduce((s, v, i) => s + v*b[i][j], 0)));
const T = m => m[0].map((_, j) => m.map(r => r[j])), app = (m, v) => m.map(r => r[0]*v[0] + r[1]*v[1] + r[2]*v[2]);
const X = t => [[1,0,0],[0,Math.cos(t),-Math.sin(t)],[0,Math.sin(t),Math.cos(t)]];
const Yr = t => [[Math.cos(t),0,Math.sin(t)],[0,1,0],[-Math.sin(t),0,Math.cos(t)]];
const Z = t => [[Math.cos(t),-Math.sin(t),0],[Math.sin(t),Math.cos(t),0],[0,0,1]];
let seed = 7; const rnd = () => (seed = (seed*16807) % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2*Math.log(rnd() + 1e-12))*Math.cos(6.2832*rnd());

// The phone: sideways, leaned back 20°, turned 25° toward the driver, mount 3° crooked.
const MOUNT = mul(Z(25*D), mul(Yr(3*D), mul(X(70*D), Z(90*D))));       // van-from-phone
const trueAx = { up: app(T(MOUNT), [0,0,1]), fwd: app(T(MOUNT), [0,1,0]) };

// Speed targets (m/s) and turn rates (deg/s, + right) by time. Starts parked on a slope.
const speedAt = t => t < 20 ? 0 : [15, 15, 5, 25, 25, 8, 20, 0, 18, 27, 10, 22][Math.floor((t - 20)/45) % 12];
const turnAt = t => { const u = (t - 20) % 120; return t < 20 ? 0 : u > 50 && u < 56 ? 15 : u > 95 && u < 115 ? -3 : 0; };
const gradeAt = s => 4*D*Math.sin(s/300 + 1.2) + 2*D*Math.sin(s/90 + .5), leanAt = s => 1.5*D*Math.sin(s/200 + 1);

function run({ level, baro, minutes = 14, vibration = .4 }) {
  const dt = .01, N = minutes*6000, st = [];
  let v = 0, s = 0, psi = .4, z = 1500;
  for (let i = 0; i <= N + 1; i++) {
    const t = i*dt, th = gradeAt(s), ph = leanAt(s), R = mul(Z(-psi), mul(X(th), Yr(ph)));
    st.push({ t, v, psi, th, ph, z, R, vel: app(R, [0, v, 0]) });
    v += Math.max(-2.5*dt, Math.min(1.5*dt, speedAt(t) - v));
    s += v*dt; z += v*Math.sin(th)*dt; psi += turnAt(t)*D*dt*Math.min(1, v/6);
  }
  const F = C.newFilter(), E = C.newElev(), Y = C.newYaw(), L = {};
  const bias = [.3*D, -.2*D, .25*D];
  let m = null, ax = null, yaw0 = null, d0 = null, psi0 = 0, gpsErr = 0, done = null;
  const err = { p: [], r: [], y: [], z: [], lagP: [] };
  for (let i = 1; i < N; i++) {
    const a = st[i], t = a.t;
    const acc = [0, 1, 2].map(k => (st[i+1].vel[k] - st[i-1].vel[k])/(2*dt)); acc[2] += G;
    const W = mul(T(a.R), st[i+1].R), wv = [(W[2][1] - W[1][2])/(2*dt), (W[0][2] - W[2][0])/(2*dt), (W[1][0] - W[0][1])/(2*dt)];
    const shake = a.v > .5 ? vibration : .02;
    const f = app(T(MOUNT), app(T(a.R), acc)).map(x => x + shake*gauss());
    const w = app(T(MOUNT), wv).map((x, k) => x + bias[k] + (a.v > .5 ? .01 : .002)*gauss() + (t > 300 ? .0005 : 0));
    C.imu(F, t, w, f);
    if (baro && i % 20 === 0) C.baro(E, t, 1013.25*Math.pow(1 - (a.z + .0015*t + .25*gauss())/44330.77, 1/.190263));
    if (i === 300) C.startCal(F);
    if (F.cal && F.cal.done && !m) {
      m = C.newMount(F.cal.up, 90, level); ax = C.axes(m); F.cal = null;
      A(t < 6, 'calibration should take about two seconds, took until ' + t);
      A(Math.hypot(...F.b.map((b, k) => b - bias[k]))/D < .03, 'gyro drift measured');
    }
    if (i % 100 === 0) {                   // GPS, once a second, 0.3 s late
      const g = st[i - 30]; gpsErr += -gpsErr/60 + .52*gauss();
      const gv = Math.max(0, g.v + .1*gauss());
      C.speedFix(F, t, gv);
      C.gpsAlt(E, t, g.z + gpsErr, 5, gv);
      if (m) {
        const h0 = C.heading(C.rows(F.q), ax);
        const o = C.learnFix(m, L, F, { t, v: gv, z: C.elevation(E) });
        if (o.fwd || o.level) {
          ax = C.axes(m); F.ax = ax;
          const adj = C.heading(C.rows(F.q), ax) - h0;
          yaw0 += adj; if (Y.d !== null) Y.d = C.wrap(Y.d - adj); if (d0 !== null) d0 = C.wrap(d0 - adj);
        }
        if (m.fdone && m.lvl && done === null) done = t;
        if (gv > 4 && Math.abs(F.yawRate) < .05) C.courseFix(Y, C.heading(C.rows(F.q), ax), C.wrap(g.psi/D + gauss()), 1);
        if (d0 === null && Y.n >= 5) d0 = Y.d;
      }
    }
    if (!m || i % 10) continue;
    const R = C.rows(F.q), at = C.attitude(R[2], ax), h = C.heading(R, ax);
    if (yaw0 === null) { yaw0 = h; psi0 = a.psi; }
    const yaw = C.wrap(h - yaw0 + (Y.d !== null && d0 !== null ? Y.d - d0 : 0));
    if (done !== null && t > done + 5) {
      err.p.push(at.pitch - a.th/D); err.r.push(at.roll - a.ph/D);
      err.y.push(C.wrap(yaw - (a.psi - psi0)/D));
    }
    if (t > 120) err.z.push(C.elevation(E) - a.z);
  }
  const rms = e => Math.sqrt(e.reduce((s, x) => s + x*x, 0)/e.length), max = e => Math.max(...e.map(Math.abs));
  return { m, done, F, fwdErr: C.angle(m.fwd, trueAx.fwd), upErr: C.angle(m.up, trueAx.up),
    pitch: [rms(err.p), max(err.p)], roll: [rms(err.r), max(err.r)], yaw: [rms(err.y), max(err.y)], z: [rms(err.z), max(err.z)] };
}

const show = (name, r) => console.log(name.padEnd(34), `learned at ${String(Math.round(r.done)).padStart(3)} s | forward off ${r.fwdErr.toFixed(1)}°, level off ${r.upErr.toFixed(2)}° |`,
  ['pitch', 'roll', 'yaw'].map(k => `${k} rms ${r[k][0].toFixed(2)}° max ${r[k][1].toFixed(2)}°`).join(' | '), `| elevation rms ${r.z[0].toFixed(1)} m max ${r.z[1].toFixed(1)} m`);

// The filter's first attitude matches gravity exactly.
{ const F = C.newFilter(), a = [3, -8, 4.5]; for (let i = 0; i < 10; i++) C.imu(F, i/100, [0,0,0], a); A(C.angle(C.upOf(F.q), a) < 1e-6); A(C.angle(C.rows(F.q)[2], a) < 1e-6); }

const a = run({ level: false, baro: true });  show('Parked on a slope, barometer', a);
const b = run({ level: false, baro: false }); show('Parked on a slope, GPS only', b);
const c = run({ level: false, baro: true, vibration: 1.5 }); show('Rough road', c);
for (const r of [a, b, c]) {
  const rough = r === c;
  A(r.done && r.done < 600, 'mount learned within ten minutes');
  A(r.fwdErr < 3, 'forward direction'); A(r.upErr < .6, 'level reference');
  A(r.pitch[0] < (rough ? .8 : .5) && r.pitch[1] < (rough ? 2 : 1.5), 'pitch'); A(r.roll[0] < .5 && r.roll[1] < 1.5, 'roll'); A(r.yaw[1] < 3, 'yaw');
}
A(a.z[0] < 3.5 && b.z[0] < 6, 'elevation');
console.log('drive ok');
