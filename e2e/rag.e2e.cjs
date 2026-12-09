/* Browser test for the AI assistant (/rag) against the real backend, a fake Gemini
   (no API key or quota used) and a THROWAWAY local Postgres:
     npx ng build && TEST_DATABASE_URL=postgres://user:pass@localhost:5432/db node e2e/rag.e2e.cjs
   The built app's production API URL is rewritten to the local backend while serving,
   so answers really stream through the browser. Resets the rag_* tables of that database. */
const puppeteer = require('puppeteer');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');

const BACKEND = path.resolve(__dirname, '../../../freeflix-backend');
const { Pool } = require(path.join(BACKEND, 'node_modules/pg'));
const { createRagSchema, startFakeGemini, makePdf, words } = require(path.join(BACKEND, 'test/rag-fixtures'));

const DB = process.env.TEST_DATABASE_URL || '';
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)[:/]/.test(DB)) {
  console.error('Refusing to run: TEST_DATABASE_URL must point at a local throwaway database.');
  process.exit(1);
}
const DIST = path.resolve(__dirname, '../dist/portfolio-shell/browser');
const API_PORT = 3997, WEB = 'http://localhost:4200';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-e2e-'));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function serveDist() {
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png' };
  return http.createServer((q, r) => {
    let p = path.join(DIST, decodeURIComponent(q.url.split('?')[0]));
    if (!p.startsWith(DIST) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(DIST, 'index.html');
    const ext = path.extname(p);
    r.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
    if (ext === '.js' || ext === '.html') {
      return r.end(fs.readFileSync(p, 'utf8').replaceAll('https://api.shivamsingh.website', `http://localhost:${API_PORT}`));
    }
    fs.createReadStream(p).pipe(r);
  }).listen(4200);
}

function startBackend(geminiPort) {
  return new Promise((resolve, reject) => {
    let logs = '';
    const p = spawn(process.execPath, ['src/index.js'], {
      cwd: BACKEND,
      env: { ...process.env, DATABASE_URL: DB, DATABASE_SSL: 'false', PORT: String(API_PORT),
             GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: `http://localhost:${geminiPort}`, RAG_MODEL_COOLDOWN_MS: '1500' },
    });
    const onData = d => { logs += d; if (/Server running/.test(logs) && /Database connected/.test(logs)) resolve(p); };
    p.stdout.on('data', onData); p.stderr.on('data', onData);
    p.on('exit', code => reject(new Error('backend exited ' + code + '\n' + logs)));
  });
}

const XSS_ANSWER = [
  '## Hello',
  'Some **bold** text.',
  '<img src="x" onerror="window.__xss = 1">',
  '<script>window.__xss = 3</script>',
  '[click me](javascript:window.__xss=2)',
].join('\n\n');

async function main() {
  const pool = new Pool({ connectionString: DB });
  await createRagSchema(pool);
  await pool.end();
  const gemini = { stepMs: 250, pieces: 6 };
  const { server: fake, port } = await startFakeGemini(gemini);
  const web = serveDist();
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  await browser.defaultBrowserContext().overridePermissions(WEB, ['clipboard-read', 'clipboard-write']);
  let backend;
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    const text = () => page.evaluate(() => document.body.innerText);
    const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };
    // Text of the newest assistant message ('' while it is still a typing indicator).
    const lastAnswer = () => page.evaluate(() => { const r = [...document.querySelectorAll('.msg-row:not(.user)')]; return r[r.length - 1]?.querySelector('.msg-content')?.innerText || ''; });
    const ask = async q => {
      const answers = await page.$$eval('.msg-row:not(.user)', r => r.length);
      await page.type('.chat-input', q);
      await page.keyboard.press('Enter');
      await until(async () => (await page.$eval('.chat-input', t => t.value)) === '', 3000);
      // wait until the new answer bubble exists (the UI updates on the next frame)
      await until(async () => (await page.$$eval('.msg-row:not(.user)', r => r.length)) > answers, 5000);
    };
    const idle = () => until(async () => !!(await page.$('.send-btn:not(.stop)')), 20000);

    // 1. Cold start: the backend is still down when the question is asked.
    await page.goto(WEB + '/rag/portfolio', { waitUntil: 'networkidle2' });
    gemini.answer = (model, body) => `Answer from ${model} with ${body.contents.length} turns`;
    await ask('Tell me about FreeFlix');
    ok(await until(async () => /Waking up the server/.test(await text()), 6000), 'cold start: "waking up the server" is shown while the API is down');
    await page.screenshot({ path: path.join(SHOTS, 'rag-waking.png') });
    backend = await startBackend(port);
    ok(await until(async () => /Answer from gemini-3\.1-flash-lite with 1 turns/.test(await lastAnswer()), 30000), 'cold start: the answer arrives once the server is up');
    await idle();

    // 2. Streaming is progressive, with a caret while it runs.
    gemini.answer = () => 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen.';
    await ask('Stream something');
    ok(await until(async () => !!(await page.$('.msg-content.streaming')) && (await lastAnswer()).length > 0, 5000), 'streaming: partial text is shown while the answer is still arriving');
    const partial = await lastAnswer();
    await idle();
    const full = await lastAnswer();
    ok(partial.length < full.length && full.startsWith(partial.trim().slice(0, 5)), `streaming: text grew from ${partial.length} to ${full.length} characters`);

    // 3. Conversation memory: the follow-up is sent with the previous turns.
    const before = gemini.calls.length;
    gemini.answer = (m, body) => `Turns sent: ${body.contents.length}`;
    await ask('And what about the second one?');
    await idle();
    ok(gemini.calls[before].body.contents.length === 5, `memory: follow-up carried earlier turns (${gemini.calls[before].body.contents.length} contents, greeting excluded)`);

    // 4. Untrusted HTML in an answer is neutralised.
    gemini.answer = () => XSS_ANSWER;
    await ask('xss please');
    await idle();
    await sleep(300);
    ok(await page.evaluate(() => !document.querySelector('.msg-row:last-child a') && /click me/.test(document.querySelector('.msg-row:last-child').innerText)),
      'safety: a javascript: link is shown as plain text, not a link');
    ok(await page.evaluate(() => window.__xss === undefined), 'safety: scripts, onerror handlers and javascript: links in answers do not run');
    ok(await page.evaluate(() => !!document.querySelector('.msg-row:last-child h2') && !document.querySelector('.msg-content img[onerror]')), 'safety: markdown still renders (headings) without event handlers');

    // 5. Stop ends the answer and the upstream request.
    gemini.stepMs = 600; gemini.pieces = 20;
    gemini.answer = () => 'word '.repeat(200);
    const stopCall = gemini.calls.length;
    await ask('Long answer please');
    ok(await until(async () => /word/.test(await lastAnswer()), 8000), 'stop: the answer started streaming');
    await page.click('.send-btn.stop');
    ok(await idle(), 'stop: the Stop button ends the answer');
    ok(await page.$eval('.chat-input', t => t.value) === '', 'input: the box is cleared after sending');
    await sleep(800);
    ok(gemini.calls[stopCall]?.aborted === true, 'stop: the request to the model was cancelled too ' + JSON.stringify(gemini.calls.slice(stopCall).map(c => [c.model, c.aborted])));
    gemini.stepMs = 60; gemini.pieces = 4;

    // 6. Regenerate replaces the last answer; Copy copies it.
    gemini.answer = () => `Fresh answer ${Date.now()}`;
    await ask('Regenerate me');
    await idle();
    const first = await lastAnswer();
    const answersBefore = await page.$$eval('.msg-row:not(.user)', r => r.length);
    await page.evaluate(() => [...document.querySelectorAll('.msg-action')].find(b => /regenerate/.test(b.textContent)).click());
    await sleep(300); await idle();
    const second = await lastAnswer();
    ok(second !== first && /Fresh answer/.test(second), 'regenerate: a new answer replaces the old one');
    ok(await page.$$eval('.msg-row:not(.user)', r => r.length) === answersBefore, 'regenerate: no extra message added');
    await page.evaluate(() => [...document.querySelectorAll('.msg-action')].reverse().find(b => /copy/.test(b.textContent)).click());
    ok(await until(async () => /copied/.test(await text()), 3000), 'copy: shows a confirmation');
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(e => 'ERR ' + e.message);
    ok(clip.trim() === second.trim(), 'copy: the answer is on the clipboard ' + JSON.stringify([clip, second]));

    // 7. Rate-limited primary model → the fallback model answers, and the badge says so.
    gemini.behaviour['gemini-3.1-flash-lite'] = '429';
    gemini.answer = model => `Hello from ${model}`;
    await ask('Who answers now?');
    await idle();
    ok(/gemma-4-31b-it/.test(await lastAnswer()) && /Gemma 4 31B/.test(await text()), 'fallback: the next model answers and is shown in the header ' + JSON.stringify(await lastAnswer()));
    delete gemini.behaviour['gemini-3.1-flash-lite'];
    await page.screenshot({ path: path.join(SHOTS, 'rag-portfolio.png'), fullPage: true });

    // 8. PDF chat: upload, page citations, current-document-only.
    const pdfPath = path.join(SHOTS, 'topics.pdf');
    fs.writeFileSync(pdfPath, makePdf([words('volcano', 700), words('glacier', 700), words('saxophone', 700)]));
    await page.goto(WEB + '/rag/pdf', { waitUntil: 'networkidle2' });
    await page.screenshot({ path: path.join(SHOTS, 'rag-pdf-start.png') });
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.upload-area')]);
    await chooser.accept([pdfPath]);
    ok(await until(async () => /uploaded successfully/.test(await text()), 30000), 'pdf: upload indexes the document');
    gemini.answer = () => 'Saxophones are covered [Excerpt 1, p. 3].';
    await ask('saxophone saxophone');
    await idle();
    ok(/Excerpt 1 · p\. 3/.test(await text()), 'pdf: the source shows its page number');
    const sent = gemini.calls[gemini.calls.length - 1].body;
    const prompt = sent.systemInstruction?.parts[0].text || sent.contents[0].parts[0].text;
    ok(/<excerpt id="1" page="3">/.test(prompt), 'pdf: excerpts are passed with page numbers');
    await page.screenshot({ path: path.join(SHOTS, 'rag-pdf.png'), fullPage: true });

    // 9. Bad file: inline error, no alert().
    let alerted = false;
    page.on('dialog', d => { alerted = true; d.dismiss(); });
    await page.click('.new-btn');
    await page.waitForSelector('.upload-area');
    const txt = path.join(SHOTS, 'notes.txt'); fs.writeFileSync(txt, 'hello');
    const [ch2] = await Promise.all([page.waitForFileChooser(), page.click('.upload-area')]);
    await ch2.accept([txt]);
    ok(await until(async () => /PDF file only/.test(await text()), 3000) && !alerted, 'pdf: a non-PDF shows an inline error, not a pop-up');
  } finally {
    await browser.close();
    web.close(); fake.close();
    if (backend) backend.kill();
  }
  console.log('screenshots: ' + SHOTS);
}
main().catch(e => { console.error(e); process.exit(1); });
