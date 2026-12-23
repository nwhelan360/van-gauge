// Drives the page in a headless browser with made-up sensor events.
// Run with: node test/page.js   (needs Playwright; serves the folder itself)
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), A = require('assert');
const root = path.join(__dirname, '..'), shots = process.env.SHOTS;
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/json' };
const server = http.createServer((q, s) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  fs.readFile(f, (e, d) => e ? s.writeHead(404).end() : s.writeHead(200, { 'content-type': types[f.split('.').pop()] || 'text/plain' }).end(d));
});
const D = Math.PI/180, mul = (a, b) => a.map(r => b[0].map((_, j) => r.reduce((s, v, i) => s + v*b[i][j], 0)));
const X = t => [[1,0,0],[0,Math.cos(t*D),-Math.sin(t*D)],[0,Math.sin(t*D),Math.cos(t*D)]], Z = t => [[Math.cos(t*D),-Math.sin(t*D),0],[Math.sin(t*D),Math.cos(t*D),0],[0,0,1]];
const T = m => m[0].map((_, j) => m.map(r => r[j])), MOUNT = mul(X(70), Z(90));     // sideways phone, leaned back 20°
const feel = (pitch, yawRate = 0, pitchRate = 0) => {     // sensor readings with the van at this pitch, turning at these rates (°/s)
  const g = mul(T(MOUNT), mul(T(X(pitch)), [[0],[0],[9.80665]])).map(r => r[0]), w = mul(T(MOUNT), mul(T(X(pitch)), [[0],[0],[-yawRate]]).map((r, i) => [r[0] + (i ? 0 : pitchRate)])).map(r => r[0]);
  return { g, w };
};

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/`, b = await chromium.launch(), errs = [];
  const open = async (w, h, scheme) => {
    const x = await b.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, geolocation: { latitude: 39, longitude: -106 }, permissions: ['geolocation'] });
    const p = await x.newPage();
    p.on('pageerror', e => errs.push(e.message)); p.on('console', c => c.type() === 'error' && errs.push(c.text()));
    await p.addInitScript(() => {          // a 50-a-second stream of motion events, steered from the test
      window.feel = null;
      setInterval(() => { const f = window.feel; if (f) dispatchEvent(new DeviceMotionEvent('devicemotion', {
        accelerationIncludingGravity: { x: f.g[0], y: f.g[1], z: f.g[2] }, rotationRate: { beta: f.w[0], gamma: f.w[1], alpha: f.w[2] }, interval: 20 })); }, 20);
    });
    await p.goto(url); return p;
  };
  const set = (p, f) => p.evaluate(f => { window.feel = f; }, f), txt = (p, id) => p.textContent('#' + id);
  const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });

  let p = await open(844, 390, 'light');
  await shot(p, 'start'); await p.click('#demo'); await p.waitForTimeout(600);
  A.match(await txt(p, 'p'), /^\d+\.\d°$/, 'demo shows pitch'); await shot(p, 'demo');

  p = await open(844, 390, 'dark');
  await p.click('#go'); await set(p, feel(0)); await p.waitForTimeout(1500);
  A.equal(await txt(p, 'ps'), 'Tap Calibrate');
  await p.click('#lvl'); await p.waitForTimeout(900); await shot(p, 'calibrating');
  await p.waitForSelector('#mlevel', { timeout: 6000 }); await shot(p, 'mount'); await p.click('#mlevel');
  await p.waitForTimeout(400); A.equal(await txt(p, 'p'), '0.0°'); A.equal(await txt(p, 'r'), '0.0°');
  // Lag: nose up 6° in half a second. The gauge must be nearly there the moment the tilt ends.
  await set(p, feel(3, 0, 12)); await p.waitForTimeout(500); await set(p, feel(6)); await p.waitForTimeout(150);
  const quick = parseFloat(await txt(p, 'p')); A(quick > 5 && quick < 7, 'no lag: ' + quick);
  await p.waitForTimeout(3000);
  A.equal(await txt(p, 'p'), '6.0°'); A.equal(await txt(p, 'ps'), 'Nose up, 11% grade'); A.equal(await txt(p, 'r'), '0.0°');
  await set(p, feel(6, 30)); await p.waitForTimeout(1000); await set(p, feel(6)); await p.waitForTimeout(400);
  const yaw = parseInt(await txt(p, 'y')); A(yaw >= 27 && yaw <= 33 && (await txt(p, 'ys')).startsWith('Right'), 'yaw ' + yaw);
  A.equal(await txt(p, 'p'), '6.0°', 'turning leaves pitch alone'); A.equal(await txt(p, 'r'), '0.0°');
  A.match(await txt(p, 'ml'), /Learning the mount/); await shot(p, 'live');
  await p.click('#set'); A.match(await txt(p, 'diag'), /gyroscope and accelerometer, (4\d|5\d) readings/); await shot(p, 'settings'); await p.click('#done');
  // Relaunch on the hill: gauges come up on their own, showing the hill; Calibrate keeps it.
  await p.reload(); await p.click('#go'); await set(p, feel(6)); await p.waitForTimeout(1500);
  A.equal(await txt(p, 'p'), '6.0°', 'pitch shows without pressing anything');
  await p.click('#lvl'); await p.waitForFunction(() => /Calibrated/.test(document.getElementById('tt').textContent), null, { timeout: 6000 });
  A.equal(await txt(p, 'p'), '6.0°'); A.match(await txt(p, 'tt'), /6\.0° nose up/);
  // Phone moved in the mount: calibration notices.
  await set(p, { g: [0, 9.80665, 0], w: [0, 0, 0] }); await p.waitForTimeout(1200); await p.click('#lvl');
  await p.waitForSelector('#mlearn', { timeout: 6000 }); A.match(await txt(p, 'mn'), /differently/); await p.click('#mlearn');
  A.equal(await txt(p, 'p'), '0.0°');
  await p.context().setOffline(true); await p.reload(); A.equal(await p.title(), 'Van gauge');
  A.deepEqual(errs, []);
  console.log('page ok'); await b.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
