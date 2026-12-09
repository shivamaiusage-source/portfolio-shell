/* Browser test for the monitoring recorder (and the dashboard, when built).
   Needs the backend running locally on :3000 against a THROWAWAY database:
     DATABASE_URL=postgres://...@localhost/... DATABASE_SSL=false node src/index.js   (in freeflix-backend)
     node e2e/monitoring.e2e.cjs
   Pages are served on http://localhost:4200 (an allowed CORS origin): /tools/* is a small
   test page, everything else is the built app from dist/. Requests to the API pass through
   puppeteer interception so tests can simulate a server outage. */
const puppeteer = require('puppeteer');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');

const API = 'http://localhost:3000/api/monitoring';
const ORIGIN = 'http://localhost:4200';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const DIST = path.resolve(__dirname, '../dist/portfolio-shell/browser');
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'mon-e2e-'));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = async url => (await fetch(url)).json();

const testPage = title => `<!doctype html><html><head><title>${title}</title></head>
<body style="font:16px sans-serif">
  <h1 id="hero" style="font-size:64px">Recorder test page</h1>
  <button id="btn" style="padding:20px">Click me</button>
  <div data-rec-mask><button id="secret">private text</button></div>
  <script src="http://localhost:3000/recorder.js"></script>
</body></html>`;

async function sessionOf(page) {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem('__mon_session')).id);
}
async function waitFor(fn, ms, step = 1000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
  return fn();
}

async function recorderTests(browser) {
  const page = await browser.newPage();
  let outageUntil = 0, failedPosts = 0, eventPosts = 0;
  await page.setRequestInterception(true);
  page.on('request', req => {
    const u = req.url();
    if (u === API + '/events' && req.method() === 'POST') {
      eventPosts++;
      if (Date.now() < outageUntil) {
        failedPosts++;
        return req.respond({ status: 503, headers: { 'access-control-allow-origin': ORIGIN }, body: 'waking up' });
      }
    }
    req.continue();
  });

  // 1. Server down for ~20 s, then back: every click arrives exactly once.
  outageUntil = Date.now() + 20000;
  await page.goto(ORIGIN + '/tools/rec-test', { waitUntil: 'load' });
  const sid = await sessionOf(page);
  for (let i = 0; i < 30; i++) { await page.click('#btn'); await sleep(250); }
  await page.click('#secret');
  const detail = await waitFor(async () => {
    const d = await getJSON(`${API}/sessions/${sid}`).catch(() => null);
    return d && d.events && d.events.filter(e => e.type === 'click').length >= 31 ? d : null;
  }, 70000, 2000);
  const clicks = (detail?.events || []).filter(e => e.type === 'click');
  ok(failedPosts >= 2, `recorder: requests failed during the outage (${failedPosts}) and were retried`);
  ok(clicks.length === 31, `recorder: all 31 clicks stored exactly once after recovery (got ${clicks.length})`);
  ok(detail?.session?.click_count === 31, `recorder: session click_count is 31 (got ${detail?.session?.click_count})`);
  ok(detail?.session?.app === 'Toolkit', `recorder: /tools pages are recorded as the Toolkit app (got ${detail?.session?.app})`);
  ok(clicks.some(e => e.target === 'button#secret'), 'recorder: data-rec-mask still hides text');

  // 2. Reload in the same tab keeps the session.
  await page.reload({ waitUntil: 'load' });
  ok(await sessionOf(page) === sid, 'recorder: session id survives a reload');

  // 3. Leaving the page sends Web Vitals by beacon.
  await page.click('#btn');
  await sleep(500);
  await page.goto('about:blank');
  // One vitals event per page load: the first load (sent at reload) and the reloaded page.
  // The first may lack LCP: browsers stop reporting LCP once the user has clicked.
  const vitals = await waitFor(async () => {
    const d = await getJSON(`${API}/sessions/${sid}`);
    const v = d.events.filter(e => e.type === 'vitals');
    return v.length >= 2 && d.events.filter(e => e.type === 'click').length >= 32 ? v : null;
  }, 15000).then(v => v || []);
  const v = vitals[vitals.length - 1]?.value || {};
  ok(vitals.length === 2, `recorder: one vitals event per page load (${vitals.length})`);
  ok(Number.isFinite(v.lcp) && v.lcp > 0, `recorder: vitals include a real LCP (${v.lcp})`);
  ok(Number.isFinite(v.fcp) && Number.isFinite(v.ttfb) && v.path === '/tools/rec-test', `recorder: fcp/ttfb/path recorded ${JSON.stringify(v)}`);
  const final = await getJSON(`${API}/sessions/${sid}`);
  ok(final.events.filter(e => e.type === 'click').length === 32, 'recorder: the click before leaving arrived (beacon), no duplicates');
  await page.close();
  return sid;
}

function serve() {
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
  return http.createServer((q, r) => {
    const url = q.url.split('?')[0];
    if (url.startsWith('/tools/')) { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(testPage('rec')); }
    let p = path.join(DIST, decodeURIComponent(url));
    if (!p.startsWith(DIST) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(DIST, 'index.html');
    if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(r);
  }).listen(4200);
}

// Long outage with more events than the offline buffer holds: the error survives,
// low-value events are dropped first, and the loss itself is reported.
async function bufferCapTest(browser) {
  const page = await browser.newPage();
  let down = true, failed = 0;
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url() === API + '/events' && req.method() === 'POST' && down) {
      failed++;
      return req.respond({ status: 503, headers: { 'access-control-allow-origin': ORIGIN }, body: '' });
    }
    req.continue();
  });
  await page.goto(ORIGIN + '/tools/cap-test', { waitUntil: 'load' });
  const sid = await sessionOf(page);
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'cap test error', filename: 'cap.js' }));
    const b = document.getElementById('btn');
    for (let i = 0; i < 1200; i++) b.click();
  });
  await waitFor(() => failed >= 1, 15000, 500);
  down = false;
  const done = await waitFor(async () => {
    const d = await getJSON(`${API}/sessions/${sid}`).catch(() => null);
    return d?.events?.some(e => e.type === 'error' && /dropped/.test(e.value?.message)) ? d : null;
  }, 60000, 2000);
  const ev = done?.events || [];
  const clicks = ev.filter(e => e.type === 'click').length;
  ok(ev.some(e => e.type === 'error' && e.value?.message === 'cap test error'), 'recorder cap: the error survived the buffer overflow');
  ok(clicks > 0 && clicks <= 1000, `recorder cap: buffer stayed capped (${clicks} of 1200 clicks kept)`);
  ok(!!done, 'recorder cap: the number of dropped events was reported');
  await page.close();
}

async function main() {
  try { await fetch('http://localhost:3000/api/health'); }
  catch { console.log('SKIP: start the backend locally on :3000 (see header)'); return; }
  const server = serve();
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    await recorderTests(browser);
    await bufferCapTest(browser);
    if (fs.existsSync(DIST) && process.env.SKIP_DASHBOARD !== '1') await require('./monitoring-dashboard.e2e.cjs')(browser, { ok, sleep, SHOTS, DIST, ORIGIN });
  } finally {
    await browser.close();
    server.close();
  }
  console.log('screenshots: ' + SHOTS);
}
main().catch(e => { console.error(e); process.exit(1); });
