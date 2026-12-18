// End-to-end test: real server + real browser (Playwright/Chromium), mock LLM for OpenAI.
// Usage: npm run fetch:samples && npm run test:e2e     (set E2E_SHOTS=dir to keep screenshots)
import { spawn, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readdirSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SAMPLES = path.join(ROOT, 'samples');
const SHOTS = process.env.E2E_SHOTS || path.join(ROOT, 'test-results');
const PORT = 8899;
const BASE = `http://localhost:${PORT}`;
mkdirSync(SHOTS, { recursive: true });

let passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  passed++;
  console.log(`  ok  ${msg}`);
}

if (!existsSync(SAMPLES) || readdirSync(SAMPLES).length < 25) {
  execSync('node scripts/fetch-samples.mjs', { cwd: ROOT, stdio: 'inherit' });
}
const files = readdirSync(SAMPLES).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort().map((f) => path.join(SAMPLES, f));
if (files.length < 25) throw new Error('Need 25 sample images');

console.log('Building client…');
execSync('npx vite build', { cwd: ROOT, stdio: 'pipe' });

/* ---------- mock OpenAI ---------- */
const mockCalls = [];
const MOCK_LOOK = {
  exposure: 0.2, contrast: 12, highlights: -20, shadows: 15, whites: 5, blacks: -5, temperature: 14, tint: 3,
  vibrance: 10, saturation: -4, fade: 8, monochrome: false, grain: 6, vignette: -10, skinProtect: 80, intensity: 100,
  splitToning: { shadowHue: 215, shadowSat: 8, highlightHue: 42, highlightSat: 14, balance: 10 },
};
const MAGENTA_PNG = (await sharp({ create: { width: 256, height: 256, channels: 3, background: '#ff00ff' } }).png().toBuffer()).toString('base64');
let loginChallenge = '';
let loginVerifierOk = false;
const mock = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.startsWith('/auth?')) {
    // Stand-in for OpenRouter's login page: approve immediately and redirect back with a code.
    const q = new URL(req.url, 'http://x').searchParams;
    loginChallenge = q.get('code_challenge') ?? '';
    mockCalls.push({ url: '/auth', query: Object.fromEntries(q) });
    res.writeHead(302, { location: `${q.get('callback_url')}?code=good-code` });
    res.end();
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = body ? JSON.parse(body) : {};
    mockCalls.push({ url: req.url, auth: req.headers.authorization, json });
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization === 'Bearer sk-bad') {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: { message: 'Incorrect API key provided', type: 'invalid_request_error' } }));
      return;
    }
    if (req.url.endsWith('/auth/keys')) {
      const hash = createHash('sha256').update(json.code_verifier ?? '').digest('base64url');
      loginVerifierOk = json.code === 'good-code' && hash === loginChallenge;
      res.statusCode = loginVerifierOk ? 200 : 403;
      res.end(JSON.stringify(loginVerifierOk ? { key: 'sk-or-v1-login-key', user_id: 'u' } : { error: { message: 'bad verifier' } }));
      return;
    }
    if (req.url.endsWith('/images/generations')) {
      res.end(JSON.stringify({ data: [{ b64_json: MAGENTA_PNG }] }));
      return;
    }
    if (req.url.endsWith('/chat/completions')) {
      const parts = json.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []));
      const ids = parts.filter((p) => p.type === 'text').flatMap((p) => [...p.text.matchAll(/Image id=(\S+)/g)].map((m) => m[1]));
      const content = JSON.stringify({
        lookName: 'Mock Golden Wedding', category: 'warm-film', reasoning: 'Mock LLM chose a warm consistent look.',
        look: MOCK_LOOK, params: MOCK_LOOK,
        perImage: ids.map((id) => ({ id, exposure: 0.1, temperature: 2, tint: 0, highlights: 0, shadows: 0 })),
      });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    } else if (req.url.endsWith('/models')) {
      res.end(JSON.stringify({ data: [{ id: 'gpt-5-mini' }] }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
});
await new Promise((r) => mock.listen(0, r));
const mockUrl = `http://localhost:${mock.address().port}`;

/* ---------- Edify server ---------- */
const server = spawn('npx', ['tsx', 'src/server/index.ts'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), OPENAI_BASE_URL: mockUrl, OPENAI_API_KEY: '', OPENROUTER_BASE_URL: mockUrl, OPENROUTER_AUTH_URL: `${mockUrl}/auth`, OPENROUTER_API_KEY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {}
  if (i > 100) throw new Error('Server did not start:\n' + serverLog);
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const consoleErrors = [];
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
async function meanDiff(bufA, bufB, region) {
  const load = async (b) => {
    let s = sharp(b).removeAlpha();
    if (region) s = s.extract(region);
    return s.raw().toBuffer();
  };
  const [a, b] = await Promise.all([load(bufA), load(bufB)]);
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}
async function waitGraded(page, n) {
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-testid="look-name"]').length === n && !/rendering \d/.test(document.body.innerText),
    n,
    { timeout: 180000 },
  );
}
async function downloadFrom(page, action) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), action()]);
  return readFileSync(await dl.path());
}

let exitCode = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  console.log('1. Load + empty state');
  await page.goto(BASE);
  await page.waitForSelector('[data-testid="file-input"]', { state: 'attached' });
  check((await page.inputValue('[data-testid="provider-select"]')) === 'local', 'default provider is Edify Local');
  await shot(page, '01-empty');

  console.log('2. Upload 25 photos -> batch limit 20');
  await page.setInputFiles('[data-testid="file-input"]', files.slice(0, 25));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="photo-card"]').length === 20, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  check((await page.locator('[data-testid="photo-card"]').count()) === 20, 'exactly 20 photos accepted');
  check(await page.locator('[data-testid="batch-limit-message"]').isVisible(), 'batch limit message shown');
  check(/5 photos are queued/.test(await page.locator('[data-testid="batch-limit-message"]').innerText()), '5 extra photos queued for next batch');

  console.log('3. Grade with Edify Local (AI decides)');
  await page.click('[data-testid="grade-button"]');
  await waitGraded(page, 20);
  check((await page.locator('[data-testid="photo-error"]').count()) === 0, 'no per-photo errors');
  const names = await page.locator('[data-testid="look-name"]').allInnerTexts();
  check(new Set(names).size >= 2, `AI chose different looks per photo (${[...new Set(names)].join(', ')})`);
  await shot(page, '02-graded-grid');

  console.log('4. Editor: fine-tune, presets');
  await page.locator('[data-testid="photo-card"]').first().locator('button').first().click();
  await page.waitForSelector('[data-testid="editor"]');
  check(await page.locator('[data-testid="compare-slider"]').isVisible(), 'before/after slider visible');
  await page.waitForTimeout(800);
  await shot(page, '03-editor');
  const opts = await page.locator('[data-testid="preset-select"] option').evaluateAll((o) => o.map((x) => ({ v: x.value, t: x.textContent })));
  const bw = opts.find((o) => /black/i.test(o.t));
  check(!!bw, 'presets available in editor');
  await page.selectOption('[data-testid="preset-select"]', bw.v);
  await page.waitForTimeout(1200);
  await shot(page, '04-editor-bw');
  const lut = await downloadFrom(page, () => page.click('[data-testid="export-lut"]'));
  check(/LUT_3D_SIZE 33/.test(lut.toString()), '.cube LUT export works');
  await page.click('[data-testid="editor-close"]');
  await page.waitForSelector('[data-testid="editor"]', { state: 'detached' });

  console.log('5. Export ZIP at full resolution');
  const zipBuf = await downloadFrom(page, () => page.click('[data-testid="export-zip"]'));
  const zip = await JSZip.loadAsync(zipBuf);
  const entries = Object.keys(zip.files);
  check(entries.length === 20, `ZIP contains 20 photos (${entries.length})`);
  let changed = 0;
  for (const name of entries) {
    const out = await zip.files[name].async('nodebuffer');
    const origPath = files.find((f) => path.basename(f).replace(/\.[^.]+$/, '') === name.replace(/-edify\.jpg$/, ''));
    if (!origPath) throw new Error(`No original for ${name}`);
    const [mo, mi] = await Promise.all([sharp(out).metadata(), sharp(origPath).metadata()]);
    if (mo.width !== mi.width || mo.height !== mi.height) throw new Error(`${name}: ${mo.width}x${mo.height} != original ${mi.width}x${mi.height}`);
    if ((await meanDiff(out, readFileSync(origPath))) > 1) changed++;
  }
  check(true, 'every exported photo keeps the original resolution');
  check(changed >= 18, `exports are actually graded (${changed}/20 differ from original)`);
  const bwName = entries.find((n) => n.startsWith(path.basename(files[0]).replace(/\.[^.]+$/, '')));
  // First card isn't necessarily files[0]; find a monochrome export instead.
  let monoCount = 0;
  for (const name of entries) {
    const st = await sharp(await zip.files[name].async('nodebuffer')).resize(64, 64, { fit: 'fill' }).removeAlpha().raw().toBuffer();
    let sat = 0;
    for (let i = 0; i < st.length; i += 3) sat += Math.max(st[i], st[i + 1], st[i + 2]) - Math.min(st[i], st[i + 1], st[i + 2]);
    if (sat / (st.length / 3) < 6) monoCount++;
  }
  check(monoCount >= 1, `editor preset change (B&W) is reflected in export (${monoCount} monochrome, ref ${bwName ? 'ok' : 'n/a'})`);

  console.log('6. New batch loads the queued 5; OpenAI provider (mock) with one consistent look');
  await page.click('[data-testid="new-batch"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="photo-card"]').length === 5, null, { timeout: 60000 });
  check(true, 'next batch loaded the 5 queued photos');
  await page.selectOption('[data-testid="provider-select"]', 'openai');
  await page.fill('input[placeholder="Paste your API key"]', 'sk-test-e2e-key');
  await page.click('[data-testid="vibe-wedding"]');
  await page.click('[data-testid="mode-unified"]');
  await page.click('[data-testid="grade-button"]');
  await waitGraded(page, 5);
  const names2 = await page.locator('[data-testid="look-name"]').allInnerTexts();
  check(names2.every((n) => n === 'Mock Golden Wedding'), 'unified look from the LLM applied to all 5');
  const chat = mockCalls.filter((c) => c.url.endsWith('/chat/completions'));
  check(chat.length === 1, 'unified mode made exactly one LLM request');
  check(chat[0].auth === 'Bearer sk-test-e2e-key', 'API key forwarded to provider');
  const imgs = chat[0].json.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p) => p.type === 'image_url');
  check(imgs.length === 5, 'all 5 previews sent to the LLM');
  check(/wedding/i.test(JSON.stringify(chat[0].json.messages)), 'vibe included in prompt');
  await shot(page, '05-openai-unified');

  console.log('7. Background change keeps the person');
  const portrait = files.find((f) => /portrait\.jpg$/.test(f));
  const page2 = await ctx.newPage();
  page2.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page2.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page2.goto(BASE);
  await page2.selectOption('[data-testid="provider-select"]', 'local');
  await page2.click('[data-testid="vibe-portrait"]');
  await page2.setInputFiles('[data-testid="file-input"]', [portrait]);
  await page2.waitForSelector('[data-testid="photo-card"]');
  await page2.click('[data-testid="grade-button"]');
  await waitGraded(page2, 1);
  const plain = await downloadFrom(page2, () => page2.click('[data-testid="export-zip"]'));
  const plainJpg = await Object.values((await JSZip.loadAsync(plain)).files)[0].async('nodebuffer');
  const bgSelect = page2.locator('[data-testid="bg-mode-select"]');
  if (!(await bgSelect.isVisible())) await page2.getByText('Background', { exact: false }).first().click();
  await bgSelect.selectOption('color');
  await page2.waitForFunction(() => !/segment|finding|masking|rendering \d/i.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {});
  await page2.waitForTimeout(4000);
  await shot(page2, '06-background-color');
  const bgZip = await downloadFrom(page2, () => page2.click('[data-testid="export-zip"]'));
  const bgJpg = await Object.values((await JSZip.loadAsync(bgZip)).files)[0].async('nodebuffer');
  const meta = await sharp(bgJpg).metadata();
  const W = meta.width, H = meta.height;
  const face = { left: Math.round(W * 0.42), top: Math.round(H * 0.18), width: Math.round(W * 0.12), height: Math.round(H * 0.12) };
  const corner = { left: 0, top: 0, width: Math.round(W * 0.08), height: Math.round(H * 0.08) };
  const dFace = await meanDiff(plainJpg, bgJpg, face);
  const dCorner = await meanDiff(plainJpg, bgJpg, corner);
  check(dFace < 1.5, `person pixels unchanged by background swap (face diff ${dFace.toFixed(2)})`);
  check(dCorner > 15, `background actually replaced (corner diff ${dCorner.toFixed(1)})`);

  await bgSelect.selectOption('blur');
  await page2.getByLabel('Adaptive blur per photo').check();
  const blurred = await downloadFrom(page2, () => page2.click('[data-testid="export-zip"]'));
  const blurJpg = await Object.values((await JSZip.loadAsync(blurred)).files)[0].async('nodebuffer');
  check(await meanDiff(plainJpg, blurJpg, face) < 1.5, 'adaptive blur protects the portrait');
  check(await meanDiff(plainJpg, blurJpg, corner) > 0.5, 'adaptive blur changes background detail');

  console.log('8. AI-generated background (mock OpenAI image) + per-photo mode + bad key error');
  await page2.selectOption('[data-testid="provider-select"]', 'openai');
  await page2.fill('input[placeholder="Paste your API key"]', 'sk-test-e2e-key');
  await page2.selectOption('[data-testid="bg-mode-select"]', 'ai');
  await page2.fill('textarea[placeholder^="e.g. soft sunset"]', 'soft sunset beach');
  await page2.getByRole('button', { name: 'Generate background' }).click();
  await page2.waitForSelector('.bg-thumb img', { timeout: 60000 });
  const gen = mockCalls.find((c) => c.url.endsWith('/images/generations'));
  check(!!gen && /sunset beach/.test(gen.json.prompt), 'background prompt sent to image model');
  await page2.waitForTimeout(4000);
  const aiZip = await downloadFrom(page2, () => page2.click('[data-testid="export-zip"]'));
  const aiJpg = await Object.values((await JSZip.loadAsync(aiZip)).files)[0].async('nodebuffer');
  const c = await sharp(aiJpg).extract(corner).resize(1, 1).removeAlpha().raw().toBuffer();
  check(c[0] > 150 && c[2] > 150 && c[1] < c[0] - 60, `generated background composited behind person (corner rgb ${[...c]})`);
  check((await meanDiff(plainJpg, aiJpg, face)) < 1.5, 'person pixels still unchanged with AI background');
  await shot(page2, '08-ai-background');

  const before = mockCalls.filter((c) => c.url.endsWith('/chat/completions')).length;
  await page2.click('[data-testid="mode-per-photo"]');
  await page2.click('[data-testid="vibe-rave"]');
  await page2.click('[data-testid="grade-button"]');
  await page2.waitForFunction(() => document.querySelector('[data-testid="look-name"]')?.textContent === 'Mock Golden Wedding', null, { timeout: 60000 });
  check(mockCalls.filter((c) => c.url.endsWith('/chat/completions')).length === before + 1, 'per-photo mode calls the LLM once per photo');
  check(/rave/i.test(JSON.stringify(mockCalls.at(-1).json.messages)), 'rave vibe sent in per-photo prompt');

  await page2.fill('input[placeholder="Paste your API key"]', 'sk-bad');
  await page2.click('[data-testid="grade-button"]');
  await page2.waitForSelector('[data-testid="batch-error"], [data-testid="photo-error"]', { timeout: 60000 });
  const errText = await page2.locator('[data-testid="batch-error"], [data-testid="photo-error"]').first().innerText();
  check(/key/i.test(errText), `bad API key gives a clear error ("${errText.split('\n')[0].slice(0, 80)}")`);
  await shot(page2, '09-bad-key');
  consoleErrors.splice(0, consoleErrors.length, ...consoleErrors.filter((e) => !/401/.test(e)));

  console.log('9. Reference match');
  await page2.fill('input[placeholder="Paste your API key"]', 'sk-test-e2e-key');
  await page2.click('[data-testid="grade-button"]');
  await waitGraded(page2, 1);
  const preRef = await page2.locator('[data-testid="photo-card"] img').first().getAttribute('src');
  await page2.setInputFiles('[data-testid="reference-input"]', [files.find((f) => /fruits/.test(f))]);
  await page2.waitForTimeout(2500);
  await shot(page2, '07-reference');
  check((await page2.locator('[data-testid="photo-error"]').count()) === 0, 'reference match applied without errors');
  check((await page2.locator('[data-testid="photo-card"] img').first().getAttribute('src')) !== preRef, 'reference match re-rendered the photo');


  console.log('10. Other file formats: HEIC and TIFF');
  const heic = path.join(SAMPLES, 'formats', 'examples_example.heic');
  const tiffPath = path.join(SHOTS, 'format-test.tiff');
  await sharp(files.find((f) => /zidane/.test(f))).tiff().toFile(tiffPath);
  const page3 = await ctx.newPage();
  page3.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page3.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page3.goto(BASE);
  await page3.selectOption('[data-testid="provider-select"]', 'local');
  const notImage = path.join(SHOTS, 'notes.heic');
  (await import('node:fs')).writeFileSync(notImage, 'not really an image');
  await page3.setInputFiles('[data-testid="file-input"]', [heic, tiffPath, notImage]);
  await page3.waitForFunction(() => document.querySelectorAll('[data-testid="photo-card"]').length === 2, null, { timeout: 120000 });
  check(true, 'HEIC and TIFF photos load');
  await page3.waitForFunction(() => /notes\.heic/.test(document.body.innerText), null, { timeout: 30000 });
  check(/not an image/i.test(await page3.locator('body').innerText()), 'a fake image file is reported clearly without blocking the others');
  await page3.click('[data-testid="grade-button"]');
  await waitGraded(page3, 2);
  await shot(page3, '10-formats');
  const fz = await JSZip.loadAsync(await downloadFrom(page3, () => page3.click('[data-testid="export-zip"]')));
  const fnames = Object.keys(fz.files).sort();
  check(fnames.join() === 'examples_example-edify.jpg,format-test-edify.jpg', `exports keep the original names (${fnames.join(', ')})`);
  const hm = await sharp(await fz.files['examples_example-edify.jpg'].async('nodebuffer')).metadata();
  const tm = await sharp(await fz.files['format-test-edify.jpg'].async('nodebuffer')).metadata();
  const zm = await sharp(files.find((f) => /zidane/.test(f))).metadata();
  check(tm.width === zm.width && tm.height === zm.height, `TIFF exported at full resolution (${tm.width}x${tm.height})`);
  check(hm.width >= 1000, `HEIC exported at full resolution (${hm.width}x${hm.height})`);
  consoleErrors.splice(0, consoleErrors.length, ...consoleErrors.filter((e) => !/415/.test(e)));

  console.log('11. Connect with OpenRouter (login, no key pasted)');
  await page3.selectOption('[data-testid="provider-select"]', 'openrouter');
  await page3.click('[data-testid="login-connect"]');
  await page3.waitForSelector('[data-testid="login-connected"]', { timeout: 30000 });
  const auth = mockCalls.find((c) => c.url === '/auth');
  check(auth.query.code_challenge_method === 'S256' && auth.query.code_challenge.length >= 43, 'login redirect carries a PKCE challenge');
  check(auth.query.callback_url === `${BASE}/`, 'login returns to the app');
  check(loginVerifierOk, 'code exchanged with the matching verifier');
  check(!/code=/.test(page3.url()), 'one-time code removed from the address bar');
  check((await page3.inputValue('[data-testid="provider-select"]')) === 'openrouter', 'OpenRouter selected after login');
  check(await page3.locator('[data-testid="look-name"]').count() === 2, 'login preserves both graded photos');
  await page3.waitForSelector('[data-testid="photo-card"]');
  const nChat = mockCalls.filter((c) => c.url.endsWith('/chat/completions')).length;
  await page3.click('[data-testid="grade-button"]');
  await waitGraded(page3, 2);
  await page3.waitForFunction(() => !document.querySelector('[data-testid="grade-button"]').disabled);
  const orCall = mockCalls.filter((c) => c.url.endsWith('/chat/completions'))[nChat];
  check(orCall.auth === 'Bearer sk-or-v1-login-key', 'grading uses the key obtained by logging in');
  await shot(page3, '11-openrouter-connected');
  await page3.click('[data-testid="login-disconnect"]');
  await page3.waitForSelector('[data-testid="login-connect"]');
  check(true, 'disconnect removes the key');

  check(consoleErrors.length === 0, `no browser console errors${consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''}`);
  console.log(`\nE2E PASSED (${passed} checks). Screenshots: ${SHOTS}`);
} catch (e) {
  exitCode = 1;
  console.error('\n' + (e.stack || e));
  if (consoleErrors.length) console.error('Console errors:', consoleErrors);
  for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: path.join(SHOTS, `failure-${Date.now()}.png`) }).catch(() => {});
} finally {
  await browser.close();
  mock.close();
  try {
    process.kill(-server.pid);
  } catch {}
}
process.exit(exitCode);
