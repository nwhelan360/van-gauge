// Orientation and elevation maths. No browser APIs, so it can be tested in Node.
const Core = (() => {
  const D = Math.PI / 180;
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
  const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;

  // W3C deviceorientation angles to a matrix. Rows are world east, north and up
  // in phone coordinates, so row 2 is "which way is up" as the phone sees it.
  function matrix(alpha, beta, gamma) {
    const a = alpha*D, b = beta*D, g = gamma*D;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    return [[ca*cg - sa*sb*sg, -sa*cb, ca*sg + sa*sb*cg],
            [sa*cg + ca*sb*sg,  ca*cb, sa*sg - ca*sb*cg],
            [-cb*sg, sb, cb*cg]];
  }
  // Up as the phone sees it when the van itself is level, from two readings on the same
  // spot facing opposite ways. The slope cancels out, so the ground needn't be level.
  const bothWays = (a, b) => unit(a.map((v, i) => v + b[i]));
  const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) / D;
  // From that level-van reading, works out the van's axes in phone coordinates.
  // Forward is away from the screen, or toward its top edge if it lies nearly flat.
  // Upright phones ignore screenAngle, so a rotation lock can't skew the result.
  // turn: degrees the screen is turned to the driver, + when the driver is on the left.
  function calibrate(up, screenAngle, turn) {
    const s = screenAngle*D, u = unit(up);
    const v = Math.abs(u[2]) > .9 ? [Math.sin(s), Math.cos(s), 0] : [0, 0, -1];
    let f = unit(v.map((x, i) => x - dot(v, u)*u[i]));
    const r = cross(f, u), t = turn*D;
    f = f.map((x, i) => x*Math.cos(t) + -r[i]*Math.sin(t));
    return { up: u, fwd: f, right: cross(f, u) };
  }
  // Samples are [up vector, orientation matrix]. Returns the averaged up vector if the
  // phone was still for the whole window, otherwise null.
  function still(samples) {
    const n = samples.length, mean = unit([0, 1, 2].map(i => samples.reduce((s, q) => s + q[0][i], 0)));
    const off = q => Math.acos(Math.min(1, dot(unit(q[0]), mean))) / D;
    const rms = Math.sqrt(samples.reduce((s, q) => s + off(q)**2, 0) / n);
    const a = samples[0][1], b = samples[n-1][1];       // total rotation, start to end
    const tr = a.reduce((s, r, i) => s + dot(r, b[i]), 0);
    const spin = Math.acos(Math.max(-1, Math.min(1, (tr - 1)/2))) / D;
    return rms < .5 && spin < 1.5 ? mean : null;
  }
  const attitude = (up, c) => ({          // + pitch nose up, + roll leaning right
    pitch: Math.asin(Math.max(-1, Math.min(1, dot(up, c.fwd)))) / D,
    roll: Math.atan2(-dot(up, c.right), dot(up, c.up)) / D });
  const heading = (m, c) => Math.atan2(dot(m[0], c.fwd), dot(m[1], c.fwd)) / D;  // clockwise

  const newTrip = () => ({ up: 0, down: 0, hi: null, dist: 0, ref: null, pts: [], step: 20 });
  function addPoint(t, e, moved) {
    t.dist += moved;
    t.hi = t.hi === null ? e : Math.max(t.hi, e);
    if (t.ref === null) t.ref = e;
    const d = e - t.ref;                  // ignore wiggles under 6 m, which are GPS noise
    if (Math.abs(d) >= 6) { if (d > 0) t.up += d; else t.down -= d; t.ref = e; }
    const last = t.pts[t.pts.length - 1];
    if (!last || t.dist - last[0] >= t.step) t.pts.push([Math.round(t.dist), Math.round(e*10)/10]);
    if (t.pts.length > 800) { t.pts = t.pts.filter((_, i) => i % 2 === 0); t.step *= 2; }
  }
  // One-dimensional Kalman filter: trusts each fix by its stated accuracy.
  function filter(k, alt, acc, time) {
    const R = Math.max(3, acc || 15) ** 2;
    if (!k || time - k.t > 60000) return { x: alt, P: R, t: time };
    const P = k.P + 4*Math.max(0, time - k.t)/1000, K = P/(P + R);
    return { x: k.x + K*(alt - k.x), P: (1 - K)*P, t: time };
  }
  function metres(a, b) {
    const h = Math.sin((b.lat-a.lat)*D/2)**2 + Math.cos(a.lat*D)*Math.cos(b.lat*D)*Math.sin((b.lon-a.lon)*D/2)**2;
    return 12742000*Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return { D, unit, wrap, matrix, calibrate, bothWays, angle, still, attitude, heading, newTrip, addPoint, filter, metres };
})();
if (typeof module !== 'undefined') module.exports = Core;
