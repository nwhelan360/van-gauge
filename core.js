// Sensor fusion and trip maths. No browser APIs, so it runs in Node for tests.
// Phone axes: x to the right edge, y to the top edge, z out of the screen.
// Angles are degrees unless a name says otherwise; sensor inputs are rad/s and m/s².
const Core = (() => {
  const D = Math.PI / 180, G = 9.80665;
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const add = (a, b, k = 1) => [a[0] + k*b[0], a[1] + k*b[1], a[2] + k*b[2]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const unit = a => { const l = len(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
  const perp = (v, n) => add(v, n, -dot(v, n));            // the part of v at right angles to unit n
  const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;
  const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) / D;

  // ---- The van's axes, as the phone sees them -------------------------------------------
  // First guess at forward: away from the screen, or toward the top of the picture if the
  // phone lies nearly flat. Driving then teaches the real direction (see learnFix).
  function guess(up, screenAngle) {
    const s = screenAngle*D, u = unit(up);
    const v = Math.abs(u[2]) > .9 ? [Math.sin(s), Math.cos(s), 0] : [0, 0, -1];
    return unit(perp(v, u));
  }
  const axes = m => { const up = unit(m.up), fwd = unit(perp(m.fwd, up)); return { up, fwd, right: cross(fwd, up) }; };
  const attitude = (up, ax) => ({         // + pitch nose up, + roll leaning right
    pitch: Math.asin(Math.max(-1, Math.min(1, dot(up, ax.fwd)))) / D,
    roll: Math.atan2(-dot(up, ax.right), dot(up, ax.up)) / D });
  const heading = (R, ax) => Math.atan2(dot(R[0], ax.fwd), dot(R[1], ax.fwd)) / D;  // clockwise, from an arbitrary start

  // ---- Attitude filter --------------------------------------------------------------------
  // The gyroscope carries every quick movement, so nothing is smoothed and nothing lags. The
  // accelerometer slowly pulls the result back to true gravity, but only when the van isn't
  // speeding up, braking or cornering, because those look like tilt to an accelerometer.
  // q turns phone coordinates into world coordinates (z up).
  const newFilter = () => ({ q: null, b: [0, 0, 0], bn: 0, t: 0, n0: 0, a0: [0, 0, 0], gyro: true,
    A: [0, 0, 0], turn: 0, lin: [0, 0, 0], yawRate: 0, blk: null, quiet: 0, still: false, boost: 0,
    ax: null,
    ctx: { fresh: false, speed: 0, steady: 0, pt: null }, cal: null });
  const rows = q => { const [w, x, y, z] = q; return [       // world x, y and up, in phone axes
    [1 - 2*(y*y + z*z), 2*(x*y - w*z), 2*(x*z + w*y)],
    [2*(x*y + w*z), 1 - 2*(x*x + z*z), 2*(y*z - w*x)],
    [2*(x*z - w*y), 2*(y*z + w*x), 1 - 2*(x*x + y*y)]]; };
  const upOf = q => [2*(q[1]*q[3] - q[0]*q[2]), 2*(q[2]*q[3] + q[0]*q[1]), 1 - 2*(q[1]*q[1] + q[2]*q[2])];
  function lock(a) {                       // the attitude whose "up" is exactly a
    const h = unit(a), w = 1 + h[2];
    if (w < 1e-6) return [0, 1, 0, 0];
    const n = Math.hypot(w, h[0], h[1]);
    return [w/n, h[1]/n, -h[0]/n, 0];
  }

  function imu(F, t, w, a) {
    const an = len(a);
    if (!(an > 1) || !(len(w) < 50)) return;
    if (!F.q) { F.a0 = add(F.a0, a); if (++F.n0 >= 10) { F.q = lock(F.a0); F.t = t; } return; }
    const dt = t - F.t;
    if (!(dt > 0)) return;
    F.t = t;
    if (dt > .5) { F.boost = 1; F.quiet = 0; F.still = false; F.blk = null; return; }   // was paused: catch up fast
    const u = upOf(F.q), wb = add(w, F.b, -1), c = F.ctx;

    const B = F.blk || (F.blk = { n: 0, t: 0, w: [0, 0, 0], w2: 0, a: [0, 0, 0], a2: 0 });
    B.n++; B.t += dt; B.w = add(B.w, w); B.w2 += dot(w, w); B.a = add(B.a, a); B.a2 += dot(a, a);
    if (B.t >= .5) { block(F, B); F.blk = null; }

    F.yawRate += (1 - Math.exp(-dt/.2))*(dot(wb, u) - F.yawRate);
    F.A = add(F.A, add(a, u, -G), dt);     // running sum of real acceleration, for learnFix
    F.turn += Math.abs(F.yawRate)*dt;

    // Cornering pushes sideways with a force known from speed and turn rate. Once the mount is
    // learned (F.ax), take it out of the reading; until then, don't trust the reading in a turn.
    const side = c.fresh ? c.speed*F.yawRate : 0, g = F.ax && side ? add(a, cross(u, F.ax.fwd), -side) : a, gn = len(g);
    // Whatever real acceleration is left (speeding up, braking, bumps) shows as pull that isn't
    // straight down. The more of it there is, the less the accelerometer gets a say.
    F.lin = add(F.lin, add(add(g, u, -G), F.lin, -1), 1 - Math.exp(-dt/.3));
    const lv = dot(F.lin, u), lh = len(add(F.lin, u, -lv));
    let K = Math.max(c.steady >= 3 && Math.abs(F.yawRate) < .03 ? .03 : .002,
      .15/(1 + (lh/.35)**4 + (lv/1.5)**2 + (F.ax ? 0 : (side/.08)**2)));
    if (F.still) K = 2;
    if (F.boost > 0) { K = 4; F.boost -= dt; }
    if (!F.gyro) K = 3;
    if (Math.abs(an - G) > 3) K = 0;
    const r = add(wb, cross([g[0]/gn, g[1]/gn, g[2]/gn], u), K), rn = len(r), h = rn*dt/2;
    const s = rn > 1e-9 ? Math.sin(h)/rn : 0, [dw, dx, dy, dz] = [Math.cos(h), r[0]*s, r[1]*s, r[2]*s];
    const [qw, qx, qy, qz] = F.q;
    const q = [qw*dw - qx*dx - qy*dy - qz*dz, qw*dx + qx*dw + qy*dz - qz*dy,
               qw*dy - qx*dz + qy*dw + qz*dx, qw*dz + qx*dy - qy*dx + qz*dw];
    const n = Math.hypot(...q);
    F.q = [q[0]/n, q[1]/n, q[2]/n, q[3]/n];
  }

  // Every half second: is the phone at rest? If so, whatever the gyroscope still reports is
  // its own drift, which is measured and removed. This is the "zeroing".
  function block(F, B) {
    const n = B.n, mw = add([0, 0, 0], B.w, 1/n), ma = add([0, 0, 0], B.a, 1/n), c = F.ctx;
    const gs = Math.sqrt(Math.max(0, B.w2/n - dot(mw, mw))), as = Math.sqrt(Math.max(0, B.a2/n - dot(ma, ma)));
    const quiet = gs < .02 && len(mw) < .08;
    // With GPS, "stopped" comes from speed. Without it, only a parked, engine-off van counts.
    const calm = quiet && (c.fresh ? c.speed < .5 && as < .6 : as < .08);
    F.quiet = calm ? F.quiet + 1 : 0;
    F.still = F.quiet >= 2;
    F.shake = as;
    if (F.still && F.gyro) { F.b = F.bn ? add(F.b, add(mw, F.b, -1), .5) : mw; F.bn++; }
    const cal = F.cal;                     // the Calibrate button: the driver says we are stopped
    if (!cal || cal.done) return;
    if (quiet && as < .6 && !(c.fresh && c.speed >= .5)) {
      cal.w = add(cal.w, mw); cal.a = add(cal.a, ma);
      if (++cal.n < 4) return;
      cal.done = true; cal.up = unit(cal.a);
      if (F.gyro) { F.b = add([0, 0, 0], cal.w, 1/cal.n); F.bn++; }
      F.boost = .5;
    } else { cal.moved = true; cal.n = 0; cal.w = [0, 0, 0]; cal.a = [0, 0, 0]; }
  }
  const startCal = F => F.cal = { n: 0, w: [0, 0, 0], a: [0, 0, 0], moved: false, done: false };

  // Call on every GPS fix (t in seconds, v in m/s).
  function speedFix(F, t, v) {
    const c = F.ctx, dt = c.pt === null ? 0 : t - c.pt;
    c.steady = c.fresh && dt > 0 && dt < 2.5 && Math.abs(v - c.speed)/dt < .25 && v > 3 ? c.steady + 1 : 0;   // seconds at even speed
    c.speed = v; c.pt = t; c.fresh = true;
  }

  // ---- Learning the mount from driving --------------------------------------------------
  // Forward: when GPS speed rises or falls on a straight road, the acceleration the phone
  // feels points along the van. Level: the climb implied by measured pitch must match the
  // climb actually gained, and the average lean on straight road is taken as zero.
  const newMount = (up, screenAngle, level) => ({ up: unit(up), fwd: guess(up, screenAngle), lvl: level,
    fok: false, fdone: false, S: [0, 0, 0], E: 0, D: 0, Cm: 0, dz: 0, rs: 0, rw: 0 });
  const progress = m => { const f = Math.min(1, m.E/600); return m.lvl ? (m.fdone ? 1 : f) : .4*f + .6*Math.min(1, m.D/2000); };
  function learnFix(m, L, F, fix) {        // fix: { t seconds, v m/s, z metres or null }
    const out = {}, h = L.h || (L.h = []);
    const now = { t: fix.t, v: fix.v, z: fix.z, A: F.A, turn: F.turn };
    const p1 = h[h.length - 1];
    let p2 = null;
    for (const p of h) if (now.t - p.t >= 1.6) p2 = p;
    h.push(now); if (h.length > 6) h.shift();
    if (!m.fdone && p2 && now.t - p2.t <= 3.6) {
      const dt = now.t - p2.t, dv = now.v - p2.v;
      if (Math.abs(dv/dt) > .4 && now.turn - p2.turn < .07 && Math.max(now.v, p2.v) > 1.5) {
        m.S = add(m.S, add(now.A, p2.A, -1), dv); m.E += dv*dv;
        const sh = perp(m.S, m.up);
        if (m.E >= 100 && len(sh)/m.E > .6) { m.fwd = unit(sh); m.fok = out.fwd = true; if (m.E >= 600) m.fdone = true; }
      }
    }
    if (!m.lvl && m.fok && m.E >= 300 && p1 && now.t - p1.t < 2.5 && now.v > 6 && now.z != null && p1.z != null) {
      const dt = now.t - p1.t, ax = axes(m), a = attitude(upOf(F.q), ax);
      m.D += now.v*dt; m.Cm += now.v*Math.sin(a.pitch*D)*dt; m.dz += now.z - p1.z;
      if (now.turn - p1.turn < .035*dt) { m.rs += a.roll*dt; m.rw += dt; }
      if (m.D >= 2000 && m.fdone) {
        const dp = Math.asin(Math.max(-1, Math.min(1, (m.Cm - m.dz)/m.D))), dr = m.rw > 30 ? m.rs/m.rw*D : 0;
        m.up = unit(add(add(add([0, 0, 0], ax.fwd, Math.sin(dp)), ax.right, -Math.sin(dr)*Math.cos(dp)), ax.up, Math.cos(dr)*Math.cos(dp)));
        m.fwd = unit(perp(m.fwd, m.up)); m.lvl = true;
        out.level = { pitch: dp/D, roll: dr/D };
      }
    }
    return out;
  }

  // ---- Yaw drift ----------------------------------------------------------------------------
  // The gyroscope knows turns instantly but drifts; GPS knows the true direction of travel but
  // only when moving. d is the slowly corrected gap between the two.
  const newYaw = () => ({ d: null, n: 0, bad: 0 });
  function courseFix(Y, head, course, dt) {
    const d = wrap(course - head);
    if (Y.d === null) { Y.d = d; Y.n = 1; return; }
    const e = wrap(d - Y.d);
    if (Math.abs(e) > 30) { if (++Y.bad >= 6) { Y.d = d; Y.n = 1; Y.bad = 0; } return; }   // reversing, or a glitch
    Y.bad = 0; Y.n++;
    Y.d = wrap(Y.d + e*Math.max(1/Y.n, Math.min(1, dt/8)));
  }

  // ---- Elevation ------------------------------------------------------------------------------
  // With a barometer: pressure gives quick, smooth changes and GPS pins the absolute level.
  // Without: GPS height, tracked together with its climb rate so steady climbs don't lag.
  const newElev = () => ({ hb: null, bt: 0, off: null, P: 0, x: null, vz: 0, p: null, gt: null, acc: null });
  function baro(E, t, hPa) {
    const h = 44330.77*(1 - Math.pow(hPa/1013.25, .190263));
    E.hb = E.hb === null || t - E.bt > 5 ? h : E.hb + (1 - Math.exp(-(t - E.bt)/.7))*(h - E.hb);
    E.bt = t;
  }
  function gpsAlt(E, t, alt, acc, v) {
    const s = Math.max(3, acc || 15), dt = E.gt === null ? 0 : Math.min(30, Math.max(0, t - E.gt));
    E.gt = t; E.acc = acc || null;
    if (E.hb !== null && t - E.bt < 5) {
      const R = 4*s*s;                     // GPS height errors wander slowly, so trust each fix less
      if (E.off === null) { E.off = alt - E.hb; E.P = s*s; return; }
      E.P += .01*dt;
      const K = E.P/(E.P + R);
      E.off += K*(alt - E.hb - E.off); E.P *= 1 - K;
      return;
    }
    if (E.x === null || dt > 20) { E.x = alt; E.vz = 0; E.p = [s*s, 0, 1]; return; }
    const q = v > 1 ? .04 : .0004;
    let [a, b, d] = E.p;
    E.x += E.vz*dt;
    a += dt*(2*b + dt*d) + q*dt**4/4; b += dt*d + q*dt**3/2; d += q*dt*dt;
    const R = s*s, k1 = a/(a + R), k2 = b/(a + R), y = alt - E.x;
    E.x += k1*y; E.vz += k2*y; E.p = [(1 - k1)*a, (1 - k1)*b, d - k2*b];
    if (v <= 1) E.vz *= .8;
  }
  const elevation = E => E.hb !== null && E.off !== null ? E.hb + E.off : E.x;

  // ---- Trip -------------------------------------------------------------------------------------
  const newTrip = () => ({ up: 0, down: 0, hi: null, dist: 0, ref: null, pts: [], step: 20 });
  function addPoint(t, e, moved, noise) {
    t.dist += moved;
    t.hi = t.hi === null ? e : Math.max(t.hi, e);
    if (t.ref === null) t.ref = e;
    const d = e - t.ref;                  // ignore wiggles smaller than the sensor's noise
    if (Math.abs(d) >= noise) { if (d > 0) t.up += d; else t.down -= d; t.ref = e; }
    const last = t.pts[t.pts.length - 1];
    if (!last || t.dist - last[0] >= t.step) t.pts.push([Math.round(t.dist), Math.round(e*10)/10]);
    if (t.pts.length > 800) { t.pts = t.pts.filter((_, i) => i % 2 === 0); t.step *= 2; }
  }
  function metres(a, b) {
    const h = Math.sin((b.lat-a.lat)*D/2)**2 + Math.cos(a.lat*D)*Math.cos(b.lat*D)*Math.sin((b.lon-a.lon)*D/2)**2;
    return 12742000*Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return { D, G, unit, wrap, angle, len, guess, axes, attitude, heading, newFilter, rows, upOf, imu, startCal, speedFix,
    newMount, progress, learnFix, newYaw, courseFix, newElev, baro, gpsAlt, elevation, newTrip, addPoint, metres };
})();
if (typeof module !== 'undefined') module.exports = Core;
