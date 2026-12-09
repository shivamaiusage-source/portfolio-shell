/* Browser test for /tools plus a smoke check of the existing routes.
   Usage:  npx ng build && node e2e/tools.e2e.cjs
   Serves dist/ on :4310, generates fixture PDFs/PNG in a temp dir, drives
   system Chrome via puppeteer, and writes screenshots to that temp dir. */
const puppeteer = require('puppeteer');
const { PDFDocument } = require('pdf-lib');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');

const DIST = path.resolve(__dirname, '../dist/portfolio-shell/browser');
const PORT = 4310, B = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-e2e-'));
const DL = path.join(TMP, 'downloads'); fs.mkdirSync(DL);
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

function serve() {
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };
  return http.createServer((q, r) => {
    let p = path.join(DIST, decodeURIComponent(q.url.split('?')[0]));
    if (!p.startsWith(DIST) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(DIST, 'index.html');
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(r);
  }).listen(PORT);
}

async function fixtures() {
  for (const [n, c] of [['a.pdf', 2], ['b.pdf', 3]]) {
    const d = await PDFDocument.create();
    for (let i = 0; i < c; i++) d.addPage().drawText(`${n} page ${i + 1}`);
    fs.writeFileSync(path.join(TMP, n), await d.save());
  }
  // 800x600 RGB PNG with a noisy pattern (so compression is measurable)
  const w = 800, h = 600, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = (x * 7 + y * 3 + ((x * y) % 13)) & 255;
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4), cr = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); cr.writeUInt32BE(crc(td)); return Buffer.concat([l, td, cr]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(path.join(TMP, 'img.png'), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

(async () => {
  if (!fs.existsSync(DIST)) throw new Error('Run `npx ng build` first.');
  await fixtures();
  const server = serve();
  const br = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const pg = await br.newPage();
  await pg.setViewport({ width: 1280, height: 900 });
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  const cdp = await pg.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
  // app.config uses eventCoalescing, so the DOM updates on the next frame after an event.
  const settle = () => pg.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))));
  const click = async sel => { await pg.click(sel); await settle(); };
  const fill = async (sel, idx, v) => {
    await pg.evaluate((sel, idx, v) => {
      const t = document.querySelectorAll(sel)[idx]; t.value = v; t.dispatchEvent(new Event('input'));
    }, sel, idx, v);
    await settle();
  };
  const go = r => pg.goto(B + r, { waitUntil: 'networkidle2' });

  // ── existing routes still render (FreeFlix shows only its navbar without the backend)
  for (const r of ['/', '/freeflix', '/rag', '/monitoring']) {
    await go(r);
    const t = await pg.evaluate(() => document.body.innerText.length);
    ok(t > 5, `existing route ${r} renders (${t} chars)`);
  }

  // ── home projects card
  await go('/');
  ok(await pg.evaluate(() => document.body.innerText.includes('Toolkit')), 'home projects grid shows Toolkit card');
  const grid = await pg.$('#projects');
  await grid.screenshot({ path: path.join(TMP, 'projects-desktop.png') });
  await pg.setViewport({ width: 390, height: 844 });
  await go('/');
  await (await pg.$('#projects')).screenshot({ path: path.join(TMP, 'projects-mobile.png') });
  const cards = await pg.$$('.flip-wrap');
  await cards[cards.length - 1].click();
  await new Promise(r => setTimeout(r, 900));
  await cards[cards.length - 1].screenshot({ path: path.join(TMP, 'toolkit-card-back-mobile.png') });
  await pg.setViewport({ width: 1280, height: 900 });

  // ── hub
  await go('/tools');
  const hub = await pg.evaluate(() => document.body.innerText);
  ok(hub.includes('Merge PDF') && hub.includes('planned'), 'hub lists live + planned tools');
  ok(!(await pg.$('app-navbar')), 'portfolio navbar hidden on /tools');
  ok((await pg.title()).startsWith('Toolkit'), 'hub title: ' + await pg.title());
  await pg.screenshot({ path: path.join(TMP, 'hub.png'), fullPage: true });
  await pg.type('.search', 'jwt');
  const n = await pg.waitForFunction(() => document.querySelectorAll('.tool').length === 1, { timeout: 3000 })
    .then(() => 1).catch(() => pg.$$eval('.tool', t => t.map(x => x.querySelector('h3').textContent)));
  ok(n === 1, 'search filters to 1 tool' + (n === 1 ? '' : ': ' + JSON.stringify(n)));

  // ── JSON
  await go('/tools/json-formatter');
  ok((await pg.title()).startsWith('JSON Formatter'), 'deep-link title: ' + await pg.title());
  await fill('textarea', 0, '{"b":1,\n "a": [1,2,}');
  await click('.tk-btn.primary');
  await pg.waitForSelector('.tk-error', { timeout: 5000 });
  const e = await pg.$eval('.tk-error', x => x.textContent);
  ok(/line 2, column 12/.test(e), 'json error position: ' + e);
  await fill('textarea', 0, '{"b":1,"a":{"d":2,"c":3}}');
  await click('input[type=checkbox]');
  await click('.tk-btn.primary');
  let out = await pg.$$eval('textarea', t => t[1].value);
  ok(out === JSON.stringify({ a: { c: 3, d: 2 }, b: 1 }, null, 2), 'json format + sort keys');

  // ── Base64
  await go('/tools/base64');
  await fill('textarea', 0, 'héllo 👋');
  await click('.tk-btn.primary');
  out = await pg.$$eval('textarea', t => t[1].value);
  ok(out === Buffer.from('héllo 👋').toString('base64'), 'base64 encode utf8: ' + out);
  await fill('textarea', 0, '');
  await click('.tk-row .tk-btn:nth-child(2)');
  out = await pg.$$eval('textarea', t => t[0].value);
  ok(out === 'héllo 👋', 'base64 decode round-trip');

  // ── JWT
  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = b64u({ alg: 'HS256', typ: 'JWT' }) + '.' + b64u({ sub: '1', exp: 1000000000, iat: 999990000 }) + '.sig';
  await go('/tools/jwt-decoder');
  await fill('textarea', 0, 'Bearer ' + jwt);
  const jt = await pg.evaluate(() => document.querySelector('.tk-main').innerText);
  ok(jt.includes('Expired') && jt.includes('HS256') && jt.includes('"sub": "1"'), 'jwt decode + expiry');
  await fill('textarea', 0, 'abc.def');
  ok((await pg.$eval('.tk-error', x => x.textContent)).includes('3 dot-separated'), 'jwt malformed error');

  // ── PDF merge
  await go('/tools/pdf-merge');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'a.pdf'), path.join(TMP, 'b.pdf'));
  await pg.waitForFunction(() => document.body.innerText.includes('3 pages'));
  await click('.tk-btn.primary');
  await pg.waitForSelector('.tk-ok');
  ok((await pg.$eval('.tk-ok', x => x.textContent)).includes('5 pages'), 'pdf merge → 5 pages');

  // ── Image
  await go('/tools/image-compress');
  await fill('input.tk-input', 0, '400');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'img.png'));
  await pg.waitForSelector('.tk-list li');
  const row = await pg.$eval('.tk-list li', x => x.innerText.replace(/\n/g, ' '));
  ok(row.includes('img.webp') && row.includes('400×300'), 'image resize + convert: ' + row);
  await pg.click('.tk-list .tk-btn');

  const meter = await pg.$eval('.tk-meter', x => x.textContent.trim().replace(/\s+/g, ' '));
  ok(meter.startsWith('0 non-analytics'), 'meter: ' + meter);

  await new Promise(r => setTimeout(r, 1500));
  const files = fs.readdirSync(DL);
  ok(files.includes('merged.pdf') && files.includes('img.webp'), 'downloads: ' + files);
  ok((await PDFDocument.load(fs.readFileSync(path.join(DL, 'merged.pdf')))).getPageCount() === 5, 'merged.pdf on disk has 5 pages');

  ok(errs.length === 0, 'no uncaught page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  console.log('artifacts:', TMP);
  await br.close();
  server.close();
})().catch(e => { console.error(e); process.exit(1); });
