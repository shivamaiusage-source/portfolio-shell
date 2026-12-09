/* Browser test for /tools plus a smoke check of the existing routes.
   Usage:  npx ng build && node e2e/tools.e2e.cjs
   Serves dist/ on :4310, generates fixture PDFs/PNG in a temp dir, drives
   system Chrome via puppeteer, and writes screenshots to that temp dir. */
const puppeteer = require('puppeteer');
const { PDFDocument } = require('pdf-lib');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { execFileSync } = require('child_process');
const RECORDER = path.resolve(__dirname, '../../../freeflix-backend/public/recorder.js'); // sibling backend repo

const DIST = path.resolve(__dirname, '../dist/portfolio-shell/browser');
const PORT = 4310, B = `http://localhost:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-e2e-'));
const DL = path.join(TMP, 'downloads'); fs.mkdirSync(DL);
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

function serve() {
  const types = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };
  return http.createServer((q, r) => {
    let p = path.join(DIST, decodeURIComponent(q.url.split('?')[0]));
    if (!p.startsWith(DIST) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(DIST, 'index.html');
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream', 'content-length': fs.statSync(p).size });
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
  const liveCards = await pg.$$eval('a.tool', a => a.length);
  ok(hub.includes('Merge PDF') && liveCards === 15 && !hub.includes('planned'), `hub lists all 15 tools as live (${liveCards})`);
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

  const waitFile = async (name, ms = 5000) => {
    for (let t = 0; t < ms; t += 100) { if (fs.existsSync(path.join(DL, name))) { await new Promise(r => setTimeout(r, 200)); return fs.readFileSync(path.join(DL, name)); } await new Promise(r => setTimeout(r, 100)); }
    throw new Error('download not found: ' + name);
  };
  const text = () => pg.evaluate(() => document.querySelector('.tk-main').innerText);

  // ── Split PDF
  await go('/tools/pdf-split');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'b.pdf'));
  await pg.waitForFunction(() => document.body.innerText.includes('3 pages'));
  await settle();
  ok((await text()).includes('2 files in a .zip: 1-2, 3'), 'split default plan');
  await fill('.tk-card input.tk-input', 0, '1-2, 5');
  ok((await text()).includes('past the last page'), 'split range validation');
  await fill('.tk-card input.tk-input', 0, '1-2, 3-');
  await click('.tk-btn.primary');
  const zip = await (require('jszip')).loadAsync(await waitFile('b_split.zip'));
  const counts = await Promise.all(Object.keys(zip.files).sort().map(async n => (await PDFDocument.load(await zip.file(n).async('uint8array'))).getPageCount()));
  ok(JSON.stringify(Object.keys(zip.files).sort()) === '["b_p1-2.pdf","b_p3.pdf"]' && counts.join() === '2,1', 'split zip: ' + Object.keys(zip.files) + ' pages ' + counts);
  await pg.evaluate(() => [...document.querySelectorAll('input[type=radio]')][1].click());
  await settle();
  await fill('.tk-card input.tk-input', 0, '3, 1');
  await click('.tk-btn.primary');
  ok((await PDFDocument.load(await waitFile('b_selected.pdf'))).getPageCount() === 2, 'split extract → 2 pages');

  // ── JPEG fixture made by the browser, with a hand-built EXIF block (Make, Orientation=6, GPS)
  const jpegB64 = await pg.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 48;
    const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 64, 48);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  const plainJpeg = Buffer.from(jpegB64, 'base64');
  const tiff = Buffer.alloc(160);
  tiff.write('MM', 0); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  const entry = (o, tag, type, count, val) => { tiff.writeUInt16BE(tag, o); tiff.writeUInt16BE(type, o + 2); tiff.writeUInt32BE(count, o + 4); val(o + 8); };
  tiff.writeUInt16BE(3, 8);
  entry(10, 0x010f, 2, 8, o => tiff.writeUInt32BE(50, o));
  entry(22, 0x0112, 3, 1, o => tiff.writeUInt16BE(6, o));
  entry(34, 0x8825, 4, 1, o => tiff.writeUInt32BE(58, o));
  tiff.write('TestCam\0', 50);
  tiff.writeUInt16BE(4, 58);
  entry(60, 1, 2, 2, o => tiff.write('N\0', o));
  entry(72, 2, 5, 3, o => tiff.writeUInt32BE(112, o));
  entry(84, 3, 2, 2, o => tiff.write('E\0', o));
  entry(96, 4, 5, 3, o => tiff.writeUInt32BE(136, o));
  [[28, 1], [36, 1], [50, 1], [77, 1], [12, 1], [32, 1]].forEach(([n, d], i) => { tiff.writeUInt32BE(n, 112 + i * 8); tiff.writeUInt32BE(d, 116 + i * 8); });
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), Buffer.from('Exif\0\0', 'binary'), tiff]);
  app1.writeUInt16BE(app1.length - 2, 2);
  const exifJpeg = Buffer.concat([plainJpeg.subarray(0, 2), app1, plainJpeg.subarray(2)]);
  fs.writeFileSync(path.join(TMP, 'photo.jpg'), exifJpeg);
  fs.writeFileSync(path.join(TMP, 'plain.jpg'), plainJpeg);

  // ── EXIF remover
  await go('/tools/exif-remover');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'photo.jpg'));
  await pg.waitForSelector('.entry');
  await settle();
  const ex = await text();
  ok(ex.includes('TestCam') && ex.includes('28.613889, 77.208889'), 'exif shows camera + GPS');
  await click('.entry .tk-btn.primary');
  const clean = await waitFile('photo_clean.jpg');
  ok(!clean.includes('TestCam'), 'clean file has no camera data');
  ok(clean.length === exifJpeg.length - app1.length + 36 && clean.subarray(-200).equals(exifJpeg.subarray(-200)), `clean = original − EXIF + 36-byte orientation stub (${exifJpeg.length} → ${clean.length}), image data untouched`);
  const dims = await pg.evaluate(async b64 => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + b64; await i.decode(); return `${i.naturalWidth}x${i.naturalHeight}`; }, clean.toString('base64'));
  ok(dims === '48x64', 'clean JPEG decodes and orientation 6 still rotates it: ' + dims);

  // ── Images to PDF
  await go('/tools/images-to-pdf');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'img.png'), path.join(TMP, 'plain.jpg'));
  await pg.waitForSelector('.tk-list li:nth-child(2)');
  await pg.select('.tk-select', 'a4');
  await settle();
  await click('.tk-btn.primary');
  const ipdf = await PDFDocument.load(await waitFile('images.pdf'));
  const sizes = ipdf.getPages().map(p => p.getSize()).map(s => `${Math.round(s.width)}x${Math.round(s.height)}`);
  ok(sizes.join() === '842x595,842x595', 'images → A4 landscape pages: ' + sizes);

  // ── Regex tester (worker + catastrophic-backtracking guard)
  await go('/tools/regex-tester');
  await pg.waitForFunction(() => document.body.innerText.includes('2 matches'), { timeout: 5000 });
  ok((await pg.$$('.hl mark')).length === 2, 'regex default highlights 2 matches');
  ok((await text()).includes('domain=example'), 'regex shows named group');
  await fill('.pattern input', 0, '(a+)+$');
  await fill('textarea', 0, 'a'.repeat(40) + 'b');
  const t0 = Date.now();
  const responsive = await pg.evaluate(() => new Promise(r => setTimeout(() => r(true), 300)));
  ok(responsive && Date.now() - t0 < 1000, 'page stays responsive while regex runs');
  await pg.waitForFunction(() => document.body.innerText.includes('Stopped after'), { timeout: 5000 });
  ok(true, 'catastrophic pattern stopped by timeout');
  await fill('.pattern input', 0, 'a{3}');
  await pg.waitForFunction(() => document.body.innerText.includes('13 matches'), { timeout: 5000 });
  ok(true, 'worker respawned and matches again');
  await fill('.pattern input', 0, '(\\w+)@(\\w+)');
  await fill('textarea', 0, 'ana@x and raj@y');
  await fill('.tk-card input.tk-input', 1, '$2:$1');
  await pg.waitForFunction(() => document.body.innerText.includes('x:ana and y:raj'), { timeout: 5000 });
  ok(true, 'regex replace with groups');

  // ── CSV ⇄ JSON
  await go('/tools/csv-json');
  await fill('textarea', 0, 'name;age;active\nAna;31;true\nRaj;27;false');
  await click('.tk-btn.primary');
  await pg.waitForFunction(() => document.querySelectorAll('textarea')[1].value.length > 0);
  const cj = JSON.parse(await pg.$$eval('textarea', t => t[1].value));
  ok(cj[0].age === 31 && cj[1].active === false && (await text()).includes('delimiter “;”'), 'csv → json typed, ; detected');
  await pg.evaluate(() => [...document.querySelectorAll('input[type=radio]')][1].click());
  await settle();
  await click('.tk-btn.primary');
  await pg.waitForFunction(() => document.querySelectorAll('textarea')[1].value.length > 0);
  ok((await pg.$$eval('textarea', t => t[1].value)).replace(/\r/g, '') === 'name,age,active\nAna,31,true\nRaj,27,false', 'json → csv round trip');
  await fill('textarea', 0, '[{"a":{"b":1},"c":[1,2]},{"d":"x"}]');
  await click('.tk-btn.primary');
  await pg.waitForFunction(() => document.querySelectorAll('textarea')[1].value.includes('a.b'));
  ok((await pg.$$eval('textarea', t => t[1].value)).split(/\r?\n/)[0] === 'a.b,c,d', 'nested json flattened, keys unioned');

  // ── Password generator
  await go('/tools/password-generator');
  const pws = await pg.$$eval('.pw span', s => s.map(x => x.textContent));
  ok(pws.length === 5 && pws.every(p => p.length === 20 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^a-zA-Z0-9]/.test(p)), 'passwords: 5 × 20 chars, every set present');
  ok((await text()).includes('bits of entropy'), 'entropy shown');
  await pg.evaluate(() => [...document.querySelectorAll('input[type=checkbox]')].slice(0, 4).forEach((c, i) => { if (i !== 2) c.click(); }));
  await settle();
  const digitsOnly = await pg.$$eval('.pw span', s => s.map(x => x.textContent));
  ok(digitsOnly.every(p => /^\d{20}$/.test(p)), 'digits-only mode');

  // ── QR
  await go('/tools/qr-generator');
  await pg.waitForFunction(() => document.body.innerText.includes('Version'), { timeout: 5000 });
  const inked = await pg.$eval('canvas', c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100) dark++; return dark; });
  ok(inked > 1000, 'qr canvas drawn (' + inked + ' dark px)');
  await click('.preview .tk-btn:nth-child(2)');
  ok((await waitFile('qr-code.svg')).toString().includes('<svg'), 'qr svg download');
  await pg.evaluate(() => [...document.querySelectorAll('input[type=radio]')][1].click());
  await settle();
  await fill('.field input', 0, 'My;Net');
  await fill('.field input', 1, 'p:ss');
  ok((await text()).includes('WIFI:T:WPA;S:My\\;Net;P:p\\:ss;;'), 'wifi payload escaped');


  const probe = file => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file]).toString());

  // ── Compress PDF: a "scanned" A4 page (noisy full-page image) and a text-only PDF
  {
    const w = 1240, h = 1754, raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = (200 + ((x * 31 + y * 17) % 50) + (Math.random() * 30 | 0)) & 255;
    const doc = await PDFDocument.create();
    const png = await doc.embedPng(await (async () => {
      const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
      const crc = b => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      const chunk = (t, d) => { const l = Buffer.alloc(4), cr = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); cr.writeUInt32BE(crc(td)); return Buffer.concat([l, td, cr]); };
      const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
      return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    })());
    for (let i = 0; i < 2; i++) doc.addPage([595.28, 841.89]).drawImage(png, { x: 0, y: 0, width: 595.28, height: 841.89 });
    fs.writeFileSync(path.join(TMP, 'scan.pdf'), await doc.save());
  }
  await go('/tools/pdf-compress');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'scan.pdf'));
  await pg.waitForFunction(() => document.body.innerText.includes('_compressed.pdf'), { timeout: 60000 });
  await settle();
  const cRow = await pg.$eval('.tk-card:last-of-type .tk-row', x => x.innerText.replace(/\n/g, ' '));
  ok(/−\d+%/.test(cRow), 'scanned PDF gets smaller: ' + cRow);
  await click('.tk-btn.primary');
  const cpdf = await PDFDocument.load(await waitFile('scan_compressed.pdf'));
  const cs = cpdf.getPages().map(p => p.getSize()).map(s => `${Math.round(s.width)}x${Math.round(s.height)}`);
  ok(cs.join() === '595x842,595x842', 'compressed keeps page count and A4 size: ' + cs);
  ok(fs.statSync(path.join(DL, 'scan_compressed.pdf')).size < fs.statSync(path.join(TMP, 'scan.pdf')).size / 3, `compressed size ${fs.statSync(path.join(DL, 'scan_compressed.pdf')).size} vs ${fs.statSync(path.join(TMP, 'scan.pdf')).size}`);
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'a.pdf'));
  await pg.waitForFunction(() => document.body.innerText.includes('a_compressed.pdf'), { timeout: 30000 });
  ok((await text()).includes('keep the original'), 'text-only PDF: warns it did not shrink');

  // ── Video fixtures (system ffmpeg): 12 s, 320x240, keyframe every second, with audio
  const vid = path.join(TMP, 'clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=12:size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=duration=12',
    '-c:v', 'libx264', '-g', '25', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vid]);

  // ── Trim video
  await go('/tools/video-trim');
  await (await pg.$('input[type=file]')).uploadFile(vid);
  await pg.waitForFunction(() => document.body.innerText.includes('0:12.0'), { timeout: 10000 });
  await pg.waitForFunction(() => document.body.innerText.includes('Video engine ready'), { timeout: 60000 });
  ok(true, 'video engine (ffmpeg.wasm) loaded from /ffmpeg/');
  await fill('input.t', 0, '2');
  await fill('input.t', 1, '6');
  await click('.tk-btn.primary');
  await pg.waitForFunction(() => document.body.innerText.includes('clip_trim.mp4'), { timeout: 60000 });
  await click('.tk-card:last-of-type .tk-btn.primary');
  fs.writeFileSync(path.join(TMP, 'fast.mp4'), await waitFile('clip_trim.mp4'));
  let pr = probe(path.join(TMP, 'fast.mp4'));
  let dur = +pr.format.duration;
  ok(Math.abs(dur - 4) < 0.6 && pr.streams.some(s => s.codec_type === 'audio'), `fast trim ≈4 s with audio (${dur.toFixed(2)} s)`);
  await pg.evaluate(() => [...document.querySelectorAll('input[type=radio]')][1].click());
  await settle();
  await fill('input.t', 0, '2.5');
  await fill('input.t', 1, '5');
  fs.renameSync(path.join(DL, 'clip_trim.mp4'), path.join(TMP, 'fast-moved.mp4'));
  await click('.tk-card .tk-btn.primary');
  await pg.waitForFunction(() => document.body.innerText.includes('clip_trim.mp4'), { timeout: 90000 });
  await click('.tk-card:last-of-type .tk-btn.primary');
  fs.writeFileSync(path.join(TMP, 'precise.mp4'), await waitFile('clip_trim.mp4'));
  dur = +probe(path.join(TMP, 'precise.mp4')).format.duration;
  ok(Math.abs(dur - 2.5) < 0.15, `precise trim = 2.5 s (${dur.toFixed(2)} s)`);
  const vm = await pg.$eval('.tk-meter', x => x.textContent.trim().replace(/\s+/g, ' '));
  ok(vm.startsWith('0 non-analytics'), 'video tool meter: ' + vm);

  // ── Extract frames (engine already loaded: shared instance)
  await go('/tools/video-frames');
  await fill('input.tk-input', 0, '2');
  await fill('input.tk-input', 1, '160');
  await (await pg.$('input[type=file]')).uploadFile(vid);
  await pg.waitForFunction(() => document.querySelectorAll('.grid figure').length > 0, { timeout: 90000 });
  await settle();
  const nFrames = (await pg.$$('.grid figure')).length;
  ok(nFrames === 6, `12 s every 2 s → 6 frames (${nFrames})`);
  const fdims = await pg.$eval('.grid img', i => i.decode().then(() => `${i.naturalWidth}x${i.naturalHeight}`));
  ok(fdims === '160x120', 'frames scaled to 160 px wide: ' + fdims);
  await click('.tk-row .tk-btn.primary');
  const fz = await (require('jszip')).loadAsync(await waitFile('clip_frames.zip'));
  ok(Object.keys(fz.files).length === 6 && Object.keys(fz.files)[0] === 'clip_0001.jpg', 'frames zip: ' + Object.keys(fz.files).slice(0, 2));
  // Regression: 1 s at 200 px crashed the wasm MJPEG encoder before frames went through PNG.
  await fill('input.tk-input', 0, '1');
  await fill('input.tk-input', 1, '200');
  await (await pg.$('input[type=file]')).uploadFile(vid);
  await pg.waitForFunction(() => document.querySelectorAll('.grid figure').length === 12, { timeout: 90000 });
  const f2 = await pg.$eval('.grid img', i => i.decode().then(async () => {
    const b = new Uint8Array(await (await fetch(i.src)).arrayBuffer());
    return `${i.naturalWidth}x${i.naturalHeight} ${b[0].toString(16)}${b[1].toString(16)}`;
  }));
  ok(f2 === '200x150 ffd8', '1 s @ 200 px → 12 JPEG frames (regression): ' + f2);
  fs.writeFileSync(path.join(TMP, 'not-a-video.mp4'), 'this is not a video');
  await (await pg.$('input[type=file]')).uploadFile(path.join(TMP, 'not-a-video.mp4'));
  await pg.waitForSelector('pre.tk-error', { timeout: 10000 });
  ok((await pg.$eval('pre.tk-error', x => x.textContent)).length > 5, 'bad video shows a visible error: ' + await pg.$eval('pre.tk-error', x => x.textContent));
  await fill('input.tk-input', 0, '0.01');
  await (await pg.$('input[type=file]')).uploadFile(vid);
  await pg.waitForFunction(() => document.body.innerText.includes('limit 300'), { timeout: 10000 });
  ok(true, 'frame-count limit enforced');

  // ── recorder.js masking (uses the backend repo's recorder, posts intercepted)
  if (fs.existsSync(RECORDER)) {
    const rp = await br.newPage();
    const posted = [];
    await rp.setRequestInterception(true);
    rp.on('request', req => {
      const u = req.url();
      if (u.endsWith('/recorder.js')) return req.respond({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(RECORDER, 'utf8') });
      if (u.startsWith('http://localhost:3000/')) {
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
        if (u.endsWith('/events')) posted.push(...JSON.parse(req.postData()).events);
        return req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
      }
      req.continue();
    });
    await rp.goto(B + '/tools/jwt-decoder', { waitUntil: 'networkidle2' });
    await rp.click('h1.tk-h1');
    await new Promise(r => setTimeout(r, 6000)); // recorder flushes every 5 s
    await rp.goto(B + '/', { waitUntil: 'networkidle2' });
    await rp.evaluate(() => document.querySelector('h1, h2').click());
    await new Promise(r => setTimeout(r, 6000));
    const clicks = posted.filter(e => e.type === 'click').map(e => e.target);
    ok(clicks.some(t => t === 'h1.tk-h1'), 'recorder: click on /tools has no text: ' + JSON.stringify(clicks));
    ok(clicks.some(t => /\[[\s\S]+\]/.test(t)), 'recorder: clicks elsewhere still include text');
    await rp.close();
  } else {
    console.log('SKIP recorder test (backend repo not found at ' + RECORDER + ')');
  }

  ok(errs.length === 0, 'no uncaught page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  console.log('artifacts:', TMP);
  await br.close();
  server.close();
})().catch(e => { console.error(e); process.exit(1); });
