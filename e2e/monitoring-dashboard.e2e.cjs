/* Dashboard part of monitoring.e2e.cjs (run that file, not this one).
   The built app calls the production API; here every such call is answered from the
   local backend on :3000, and individual tests can replace answers to simulate
   a cold start (503s), an outage (500s) or an older backend (404 for new endpoints). */
const fs = require('fs'), path = require('path');

const PROD_API = 'https://api.shivamsingh.website';
const LOCAL = 'http://localhost:3000';
const RECORDER = path.resolve(__dirname, '../../../freeflix-backend/public/recorder.js');

module.exports = async function dashboardTests(browser, { ok, sleep, SHOTS, ORIGIN }) {
  // Seed enough sessions for pagination, plus an error and vitals to show.
  const ip = '198.51.100.' + Math.floor(Math.random() * 200 + 1);
  const tag = Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
  for (let i = 0; i < 30; i++) {
    const sessionId = 'e2e-dash-' + Date.now() + '-' + i;
    const events = [{ type: 'nav', ts: Date.now() - 5000, target: '/tools/pdf-merge' }, { type: 'click', ts: Date.now(), x: 10, y: 10 }];
    if (i < 3) events.push({ type: 'error', ts: Date.now(), target: 'main.js', value: { message: `Cannot read properties of undefined (reading '${tag}${i}')` } });
    if (i < 5) events.push({ type: 'vitals', ts: Date.now(), value: { lcp: 1800 + i * 400, cls: 0.02, inp: 90, fcp: 900, ttfb: 120, load: 1500, path: '/tools' } });
    await fetch(LOCAL + '/api/monitoring/events', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify({ sessionId, batchId: 'seed', app: 'Toolkit', events }) });
  }

  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  let mode = 'normal';                       // normal | waking | down | old-backend
  let wakingUntil = 0, statsCalls = 0;
  const sessionPages = {};                   // offset -> ids returned, from the proxied responses
  await page.setRequestInterception(true);
  page.on('request', async req => {
    const u = req.url();
    if (!u.startsWith(PROD_API)) return req.continue();
    if (u.endsWith('/recorder.js')) return req.respond({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(RECORDER, 'utf8') });
    const cors = { 'access-control-allow-origin': ORIGIN };
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'content-type, authorization' } });
    if (u.includes('/monitoring/stats')) statsCalls++;
    if (mode === 'waking' && Date.now() < wakingUntil) return req.respond({ status: 503, headers: cors, body: '' });
    if (mode === 'down') return req.respond({ status: 500, headers: cors, contentType: 'application/json', body: '{"error":"Internal error"}' });
    if (mode === 'old-backend' && /\/monitoring\/(errors|vitals)/.test(u)) return req.respond({ status: 404, headers: cors, body: 'Cannot GET' });
    try {
      const r = await fetch(LOCAL + u.slice(PROD_API.length), { method: req.method(), headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: req.postData() });
      const body = await r.text();
      if (u.includes('/monitoring/sessions?')) sessionPages[new URL(u).searchParams.get('offset')] = JSON.parse(body).sessions.map(x => x.id);
      req.respond({ status: r.status, headers: cors, contentType: 'application/json', body });
    } catch (e) { req.respond({ status: 502, headers: cors, body: '' }); }
  });
  const text = () => page.evaluate(() => document.body.innerText);
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(300); } return false; };
  const clickText = (sel, t) => page.evaluate((sel, t) => {
    const el = [...document.querySelectorAll(sel)].find(e => e.textContent.trim().startsWith(t)); el?.click(); return !!el;
  }, sel, t);

  // 1. Cold start: 503s for ~8 s → "waking" banner, then data appears and the banner goes.
  mode = 'waking'; wakingUntil = Date.now() + 8000;
  await page.goto(ORIGIN + '/monitoring', { waitUntil: 'domcontentloaded' });
  ok(await until(async () => /Waking up the server/.test(await text()), 8000), 'dashboard: shows the waking-server banner during a cold start');
  await page.screenshot({ path: path.join(SHOTS, 'dash-waking.png') });
  ok(await until(async () => /Recent sessions/.test(await text()) && !/Waking up/.test(await text()) && await page.$('.srow'), 30000),
    'dashboard: recovers by itself once the server answers');
  mode = 'normal';

  // 2. Overview, Toolkit in the app list, pagination.
  const t = await text();
  ok(/Toolkit/.test(t), 'dashboard: Toolkit is listed as an app');
  ok(/1–25 of \d+/.test(t), 'dashboard: shows a 25-row page with the total: ' + (t.match(/\d+–\d+ of \d+/) || [''])[0]);
  await page.screenshot({ path: path.join(SHOTS, 'dash-overview.png'), fullPage: true });
  await clickText('.pager button', 'Older');
  ok(await until(async () => sessionPages['25'] && (await page.$$('.srow')).length === sessionPages['25'].length, 8000), 'dashboard: "Older" loads page 2');
  ok(/26–\d+ of \d+/.test(await text()), 'dashboard: page 2 label');
  const p1 = sessionPages['0'] || [], p2 = sessionPages['25'] || [];
  ok(p1.length === 25 && p2.length > 0 && !p2.some(id => p1.includes(id)), `dashboard: page 2 has different sessions (${p1.length} + ${p2.length}, no overlap)`);
  ok((await page.$$('.srow')).length === p2.length, 'dashboard: page 2 rows rendered');

  // 3. Errors view groups the seeded errors; Performance view shows vitals.
  await clickText('.sb-item', 'Errors');
  ok(await until(async () => /Error groups/.test(await text()) && /Cannot read properties of undefined/.test(await text()), 10000), 'dashboard: error groups panel lists the error');
  const grp = await page.evaluate(tag => [...document.querySelectorAll('app-error-groups-panel tr')].map(r => r.innerText).find(t => t.includes(`reading '${tag}`)) || '', tag);
  ok(/\t3\t/.test(grp) || /\s3\s/.test(grp), 'dashboard: 3 occurrences grouped into one row: ' + grp.replace(/\s+/g, ' ').slice(0, 120));
  await page.screenshot({ path: path.join(SHOTS, 'dash-errors.png'), fullPage: true });
  await clickText('.sb-item', 'Performance');
  ok(await until(async () => /Web Vitals/.test(await text()) && await page.$('.vt-card'), 10000), 'dashboard: Web Vitals panel renders');
  ok(/\/tools/.test(await text()), 'dashboard: vitals table lists the /tools page');
  await page.screenshot({ path: path.join(SHOTS, 'dash-vitals.png'), fullPage: true });

  // 4. Older backend without /errors and /vitals: panels explain instead of breaking.
  mode = 'old-backend';
  await page.goto(ORIGIN + '/monitoring', { waitUntil: 'networkidle2' });
  await clickText('.sb-item', 'Performance');
  ok(await until(async () => /need the latest backend/.test(await text()), 8000), 'dashboard: vitals panel handles a backend without /vitals');
  await clickText('.sb-item', 'Errors');
  ok(await until(async () => /needs the latest backend/.test(await text()), 8000), 'dashboard: error panel handles a backend without /errors');

  // 5. Server error: error banner with Retry, which recovers.
  mode = 'down';
  await page.goto(ORIGIN + '/monitoring', { waitUntil: 'networkidle2' });
  ok(await until(async () => /Couldn't reach the monitoring server/.test(await text()), 8000), 'dashboard: shows an error with Retry when the API fails');
  await page.screenshot({ path: path.join(SHOTS, 'dash-down.png') });
  mode = 'normal';
  await clickText('.api-banner button', 'Retry');
  ok(await until(async () => !/Couldn't reach/.test(await text()) && await page.$('.srow'), 8000), 'dashboard: Retry recovers');

  // 6. Session detail: a realistic session turned into a summary, journey, timeline, click map and health panel.
  const rich = 'e2e-rich-' + Date.now();
  const t0 = Date.now() - 200000;
  const at = (s, e) => ({ ts: t0 + s * 1000, ...e });
  const richEvents = [
    at(0,   { type: 'nav', target: '/tools', value: { app: 'Toolkit' } }),
    at(5,   { type: 'scroll', value: { depth: 20 } }), at(12, { type: 'scroll', value: { depth: 45 } }), at(20, { type: 'scroll', value: { depth: 80 } }),
    at(25,  { type: 'click', x: 300, y: 200, target: 'a.tk-card[Merge PDF]' }),
    at(30,  { type: 'dom', value: { mutations: 12 } }),
    at(60,  { type: 'nav', target: '/tools/pdf-merge', value: { app: 'Toolkit' } }),
    at(70,  { type: 'click', x: 600, y: 400, target: 'button.tk-btn[Merge]' }),
    at(70.2, { type: 'click', x: 602, y: 401, target: 'button.tk-btn[Merge]' }),
    at(70.4, { type: 'click', x: 605, y: 398, target: 'button.tk-btn[Merge]' }),
    at(70.6, { type: 'click', x: 601, y: 402, target: 'button.tk-btn[Merge]' }),
    at(90,  { type: 'error', target: 'main.js', value: { message: "Cannot read properties of null (reading 'pages')", line: 10, stack: 'TypeError: Cannot read properties of null\n    at merge (main.js:10:5)' } }),
    at(92,  { type: 'error', target: 'main.js', value: { message: "Cannot read properties of null (reading 'pages')", line: 10 } }),
    at(100, { type: 'vitals', value: { lcp: 3200, cls: 0.02, inp: 620, fcp: 1200, ttfb: 300, load: 1500, path: '/tools' } }),
    at(130, { type: 'nav', target: '/rag', value: { app: 'RAG' } }),
    at(150, { type: 'click', x: 100, y: 500, target: 'button.suggestion-btn[Tell me about FreeFlix]' }),
    at(190, { type: 'scroll', value: { depth: 35 } }),
  ];
  await fetch(LOCAL + '/api/monitoring/session', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ id: rich, app: 'Toolkit', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', screenW: 1440, screenH: 900 }) });
  await fetch(LOCAL + '/api/monitoring/events', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ sessionId: rich, batchId: 'rich-1', app: 'Toolkit', events: richEvents }) });

  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(ORIGIN + '/monitoring/session/' + rich, { waitUntil: 'networkidle2' });
  ok(await until(async () => /summary/i.test(await text()), 10000), 'session detail: loads with a summary');
  const t6 = await text();
  ok(/Desktop visitor on Chrome 131 \(Windows\) stayed 3m 10s and viewed 3 pages/.test(t6), 'session detail: plain-English summary of device, duration and pages');
  ok(/Most time was spent on \/tools\/pdf-merge \(1m 10s\)/.test(t6), 'session detail: summary names the page with the most time');
  ok(/1 burst of rapid repeated clicks/.test(t6) && /2 JavaScript errors \(1 distinct\), first on \/tools\/pdf-merge/.test(t6), 'session detail: summary flags rage clicks and errors on the right page');
  ok(/Slow experience: INP 620ms/.test(t6), 'session detail: summary flags poor Web Vitals');
  ok((await page.$$('app-session-journey .step')).length === 3, 'session detail: journey lists 3 pages');
  ok(/80% scrolled/.test(t6) && /1m 0s on page/.test(t6), 'session detail: journey shows time on page and scroll depth');
  ok((await page.$$('app-click-map .rage')).length === 1, 'session detail: rage click marked on the click map');
  ok(/button\.tk-btn\[Merge\]\s*4/.test(await page.$eval('app-click-map .top', e => e.innerText)), 'session detail: most-clicked element listed with its count');
  await page.evaluate(() => [...document.querySelectorAll('app-click-map .tabs button')].find(b => b.textContent.trim() === '/rag').click());
  await sleep(300);
  ok((await page.$$('app-click-map .dot')).length === 1, 'session detail: click map filters by page');
  ok(/INP[\s\S]*620ms[\s\S]*Poor/.test(await page.$eval('app-session-health', e => e.innerText)), 'session detail: vitals rated (INP poor)');
  await page.$eval('app-session-health .err-head', b => { b.scrollIntoView(); b.click(); });
  await sleep(200);
  ok(/at merge \(main\.js:10:5\)/.test(await page.$eval('app-session-health', e => e.innerText)), 'session detail: error expands to its stack trace');
  await page.screenshot({ path: path.join(SHOTS, 'session-detail.png'), fullPage: true });

  // Event log: readable lines, search, and jumping from the timeline.
  ok(/Clicked button\.tk-btn\[Merge\]/.test(await page.$eval('.ev-list', e => e.innerText)), 'event log: events read as sentences');
  const total = await page.$$eval('.ev-item', r => r.length);
  await page.type('.ev-search input', 'merge');
  await sleep(300);
  const searched = await page.$$eval('.ev-item', r => r.length);
  ok(searched > 0 && searched < total, `event log: search narrows the list (${total} → ${searched})`);
  await page.$eval('.ev-search input', i => { i.value = ''; i.dispatchEvent(new Event('input')); });
  await sleep(200);
  // the busiest clicks column: the rage-click burst around 1:10
  await page.$$eval('app-activity-timeline .col', cs => {
    const c = cs.filter(x => / clicks around /.test(x.title)).sort((a, b) => parseInt(b.title) - parseInt(a.title))[0];
    c.scrollIntoView({ block: 'center' }); c.click();
  });
  await sleep(300);
  const inRange = await page.$$eval('.ev-item', r => r.length);
  ok(!!(await page.$('.range-pill')) && inRange > 0 && inRange < total, `event log: clicking the timeline shows that moment (${inRange} of ${total})`);
  await page.$eval('.range-pill button', b => b.click());
  await sleep(200);
  ok((await page.$$eval('.ev-item', r => r.length)) === total, 'event log: clearing the range shows everything again');

  // A small screen stacks everything into one readable column.
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await sleep(400);
  await page.screenshot({ path: path.join(SHOTS, 'session-detail-mobile.png'), fullPage: true });
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'session detail: no sideways scrolling on a phone');

  ok(statsCalls > 0, 'dashboard: test proxy saw the API traffic');
  await page.close();
};
