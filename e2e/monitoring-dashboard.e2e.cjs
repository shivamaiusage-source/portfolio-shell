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

  // 6. Session detail: timeline dots are spread over time, vitals are shown.
  const sid = await page.evaluate(async () => {
    const r = await fetch('http://localhost:3000/api/monitoring/sessions?limit=100&app=Toolkit');
    const d = await r.json();
    return d.sessions.find(s => s.id.startsWith('e2e-dash-') && s.id.endsWith('-0'))?.id;
  });
  await page.goto(ORIGIN + '/monitoring/session/' + sid, { waitUntil: 'networkidle2' });
  ok(await until(async () => /LCP 1\.80s/.test(await text()), 8000), 'session detail: vitals event shows LCP');
  const lefts = await page.$$eval('.tl-dot', ds => ds.map(d => d.style.left));
  ok(new Set(lefts).size > 1, 'session detail: timeline dots are spread out: ' + lefts.join(','));
  await page.screenshot({ path: path.join(SHOTS, 'session-detail.png'), fullPage: true });

  ok(statsCalls > 0, 'dashboard: test proxy saw the API traffic');
  await page.close();
};
