// The whole product against the REAL server, in WebKit (it plays the H.264 light copy; Playwright's Chromium does not).
//
//   npm run build -w web && npm run test:full -w web
//
// It starts its own server on port 4896 with its own media folder (media/live-full), so the editor you are using on
// 4890 and its videos are never touched, and removes that folder when it is done. Set API_URL to use a server that is
// already running instead (nothing is started or stopped then; the videos it makes are still removed).
//
// What it walks through, each step checked against the server's own state and against the screen:
//   a  Home: a dropped video edits itself with "LinkedIn talking head", step by step, and ends on "Needs you"
//   b  the editor: cut, undo, takes, look, name title, your own music (uploaded), a sound effect, caption style
//   c  export wide, then tall with the framing dragged: the files, measured, and looked at next to the preview
//   d  approval: sent with no Slack, the approver's page on a phone, notes, send again, approve
//   e  schedule: a channel that is not connected waits; "I posted it myself"; Home's pills and filters
//   f  repurpose to Reels 9:16, and deleting versions without losing the recording
//   g  reloads lose nothing; two windows on one video never overwrite each other silently
//   r  the same flow in short on a real spoken clip (media/hardening/src/obama-vfr-mono.mp4)
//   h  a talk of nearly 19 minutes: import, open, scroll, play, cut, export, with timings
//
// SECTIONS=abc runs only those (they build on each other: state is kept in the media folder between runs with KEEP=1).
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { webkit } from 'playwright';
import { createServer } from 'vite';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const shots = join(here, 'shots');
mkdirSync(shots, { recursive: true });

const ownServer = !process.env.API_URL;
const PORT = 4896;
const api = process.env.API_URL || `http://127.0.0.1:${PORT}`;
const mediaDir = resolve(repo, process.env.LIVE_MEDIA_DIR || 'media/live-full');
const work = join(mediaDir, '_work');
const stateFile = join(mediaDir, '_state.json');
const sections = (process.env.SECTIONS || 'abcdegfrh').split('');
const keep = process.env.KEEP === '1';
const REAL_CLIP = join(repo, 'media/hardening/src/obama-vfr-mono.mp4');
const LONG_CLIP = join(repo, 'media/hardening/src/lih-wikimania-2014-360p.mp4');
const mod = 'Meta';

// The server's own ffmpeg, so nothing else has to be installed.
const requireFromServer = createRequire(join(repo, 'server/package.json'));
const FFMPEG = requireFromServer('@ffmpeg-installer/ffmpeg').path;
const FFPROBE = requireFromServer('@ffprobe-installer/ffprobe').path;

let checks = 0;
function check(ok, what) {
  if (!ok) throw new Error(`Check failed: ${what}`);
  checks++;
  console.log(`    ok  ${what}`);
}
const note = what => console.log(`        ${what}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- the server ----------

let serverProcess = null;
async function startServer() {
  mkdirSync(mediaDir, { recursive: true });
  const env = {
    ...process.env, PORT: String(PORT), MEDIA_DIR: mediaDir, MODELS_DIR: resolve(repo, 'media/models'), SCHEDULER_SECONDS: '2',
    // Nothing outside is connected in this run, whatever the computer's own .env says.
    SLACK_BOT_TOKEN: '', SLACK_CHANNEL: '', SLACK_WEBHOOK_URL: '', SLACK_SIGNING_SECRET: '', POST_UNCONNECTED: '', PUBLIC_URL: '',
  };
  serverProcess = spawn(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), 'src/main.ts'], { cwd: join(repo, 'server'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  serverProcess.stdout.on('data', d => { log += d; });
  serverProcess.stderr.on('data', d => { log += d; });
  serverProcess.on('exit', code => { if (code) console.error(`the server stopped (${code}):\n${log.slice(-2000)}`); });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${api}/api/health`)).ok) return; } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error(`The server did not start:\n${log}`);
}

// ---------- the server, asked directly ----------

const getJson = async path => { const res = await fetch(api + path); if (!res.ok) throw new Error(`${path} answered ${res.status}`); return res.json(); };
const read = id => getJson(`/api/projects/${id}`);
const list = () => getJson('/api/projects');
const remove = id => fetch(`${api}/api/projects/${id}`, { method: 'DELETE' });
const mediaFile = path => join(process.env.API_MEDIA_DIR ? resolve(repo, process.env.API_MEDIA_DIR) : mediaDir, path);
const exists = path => existsSync(mediaFile(path));
/** Waits until the stored video satisfies `ok`, and returns it. The screen is only believed once the server agrees. */
async function until(id, ok, what, timeout = 60000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await read(id).catch(() => null);
    if (last && ok(last)) return last;
    await sleep(250);
  }
  throw new Error(`Check failed: the server never showed ${what}`);
}

// ---------- measuring files ----------

async function probe(file) {
  const { stdout } = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const raw = JSON.parse(stdout);
  const v = raw.streams.find(s => s.codec_type === 'video'), a = raw.streams.find(s => s.codec_type === 'audio');
  return { width: v?.width, height: v?.height, duration: Number(raw.format.duration), videoDuration: Number(v?.duration ?? raw.format.duration), audio: a ? { codec: a.codec_name, channels: a.channels, rate: Number(a.sample_rate), duration: Number(a.duration ?? 0) } : null, size: Number(raw.format.size) };
}
const ffmpegLog = async args => (await run(FFMPEG, ['-hide_banner', '-nostats', ...args, '-f', 'null', '-'], { maxBuffer: 64 * 1024 * 1024 })).stderr;
/** Integrated loudness (LUFS) and true peak (dBTP) of a file's sound. */
async function loudness(file) {
  const log = await ffmpegLog(['-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=verbose']);
  const summary = log.slice(log.lastIndexOf('Summary:'));
  return { lufs: Number(/\bI:\s*(-?[\d.]+)\s*LUFS/.exec(summary)?.[1]), peak: Number(/\bPeak:\s*(-?[\d.]+)\s*dBFS/.exec(summary)?.[1]) };
}
/** How loud (RMS, dB) a narrow band around `hz` is between two moments of a file. */
async function bandLevel(file, hz, from, to) {
  const log = await ffmpegLog(['-i', file, '-vn', '-af', `atrim=start=${from.toFixed(3)}:end=${to.toFixed(3)},bandpass=f=${hz}:t=h:w=300,bandpass=f=${hz}:t=h:w=300,astats=measure_overall=RMS_level:measure_perchannel=none`]);
  const m = /RMS level dB:\s*(-?[\d.]+|-inf)/.exec(log.slice(log.lastIndexOf('Overall')));
  return m ? (m[1] === '-inf' ? -120 : Math.max(-120, Number(m[1]))) : NaN;
}
async function frameAt(file, t, out) {
  await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', Math.max(0, t).toFixed(3), '-i', file, '-frames:v', '1', out]);
  return out;
}

/** A WAV file of steady tones: the low one is the "music", the high one sits where no voice does, so it can be found in the mix. */
function toneWav(shared, seconds, freqs = [440, 12000], level = 0.22) {
  const rate = 48000, n = Math.round(seconds * rate), data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = freqs.reduce((s, f) => s + Math.sin((2 * Math.PI * f * i) / rate), 0) * (level / freqs.length) * 2;
  return Buffer.from(shared.wavBytes([data], rate));
}
const MUSIC_HZ = 12000;

// ---------- the suite ----------

const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
const keepState = () => { mkdirSync(mediaDir, { recursive: true }); writeFileSync(stateFile, JSON.stringify(state, null, 1)); };
const timings = state.timings ?? (state.timings = {});

if (ownServer) await startServer();
mkdirSync(work, { recursive: true });
const vite = await createServer({ root: join(here, '..'), logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
/** The shared rules, loaded as the app loads them, so the checks use the very same formulas. */
const shared = await vite.ssrLoadModule('@bmv/shared');

const browser = await webkit.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const problems = [];
const watch = (p, name) => {
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  p.on('pageerror', e => problems.push(`${name}: ${e}`));
};
watch(page, 'editor');

const shot = (file, p = page) => p.screenshot({ path: join(shots, `full-${file}.png`) });
const toastText = (p = page) => p.locator('.ve-toast.is-on').textContent({ timeout: 4000 }).catch(() => '');
const quiet = (p = page) => p.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 }).catch(() => {});
const savedOn = (p = page) => p.waitForFunction(() => document.querySelector('.ve-save')?.textContent === 'Saved', null, { timeout: 15000 });
const rail = (key, p = page) => p.locator(`.ve-step[data-step="${key}"]`);
const step = async (key, p = page) => { await rail(key, p).click(); await p.locator(`.ve-step.is-sel[data-step="${key}"]`).waitFor(); };
const videoReady = (p = page) => p.waitForFunction(() => document.querySelector('.ve-frame video')?.readyState >= 2, null, { timeout: 30000 });
const card = (id, p = page) => p.locator(`.ve-vidw:has(button[aria-label])`).filter({ has: p.locator(`[data-card="${id}"]`) });
const outOf = doc => shared.projectDurations(doc).out;

/** Moves the playhead to a moment of the FINISHED video by clicking the ruler, as a person would, and waits for the picture. */
async function seekOut(tOut, doc, p = page) {
  const t = shared.outToSource(tOut, doc.cuts, doc.media.duration) + 0.004;
  const r = await p.locator('.ve-ruler').boundingBox();
  const w = await p.locator('.ve-tlin').evaluate(el => el.getBoundingClientRect().width);
  await p.mouse.click(r.x + (t / doc.media.duration) * w, r.y + 10);
  await p.waitForFunction(() => { const v = document.querySelector('.ve-frame video'); return v && !v.seeking && v.readyState >= 2; }, null, { timeout: 15000 });
  await p.waitForTimeout(450); // the graphics' 300 ms ease, and the look's next drawn frame
  const at = await p.evaluate(() => document.querySelector('.ve-frame video').currentTime);
  return shared.sourceToOut(at, doc.cuts, doc.media.duration);
}

/**
 * Two pictures of the same moment, side by side in numbers: the preview's frame (a screenshot of the stage) and the
 * finished file's frame. Both are drawn at the same small size in a page, then compared region by region.
 * Returns the mean difference per colour channel (0..255) overall, and for each named region (shares of the frame).
 */
async function comparePictures(previewPng, exportPng, regions = {}) {
  const tool = await context.newPage();
  const b64 = f => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
  const result = await tool.evaluate(async ([a, b, regions]) => {
    const load = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const [A, B] = await Promise.all([load(a), load(b)]);
    const W = 480, H = Math.round(W * (B.height / B.width));
    const px = img => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
    const pa = px(A), pb = px(B);
    const diff = (x0, y0, x1, y1) => {
      let sum = 0, n = 0; const mean = [[0, 0, 0], [0, 0, 0]];
      for (let y = Math.floor(y0 * H); y < Math.ceil(y1 * H); y++) for (let x = Math.floor(x0 * W); x < Math.ceil(x1 * W); x++) {
        const i = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) { sum += Math.abs(pa[i + c] - pb[i + c]); mean[0][c] += pa[i + c]; mean[1][c] += pb[i + c]; }
        n++;
      }
      return { diff: sum / (n * 3), preview: mean[0].map(v => Math.round(v / n)), file: mean[1].map(v => Math.round(v / n)) };
    };
    /** The box around everything close to a colour, as shares of the frame: where a white card or a dark caption box sits. */
    const boxOf = (data, [r, g, b], tol, [x0, y0, x1, y1]) => {
      let L = W, T = H, R = -1, Bm = -1, n = 0;
      for (let y = Math.floor(y0 * H); y < Math.ceil(y1 * H); y++) for (let x = Math.floor(x0 * W); x < Math.ceil(x1 * W); x++) {
        const i = (y * W + x) * 4;
        if (Math.abs(data[i] - r) <= tol && Math.abs(data[i + 1] - g) <= tol && Math.abs(data[i + 2] - b) <= tol) { n++; if (x < L) L = x; if (x > R) R = x; if (y < T) T = y; if (y > Bm) Bm = y; }
      }
      return n < 12 ? null : { x: L / W, y: T / H, w: (R - L + 1) / W, h: (Bm - T + 1) / H, n };
    };
    const out = { size: [A.width, A.height, B.width, B.height], ratio: [A.width / A.height, B.width / B.height], all: diff(0, 0, 1, 1), regions: {}, boxes: {} };
    for (const [name, r] of Object.entries(regions)) {
      if (r.colour) out.boxes[name] = { preview: boxOf(pa, r.colour, r.tol ?? 22, r.within ?? [0, 0, 1, 1]), file: boxOf(pb, r.colour, r.tol ?? 22, r.within ?? [0, 0, 1, 1]) };
      else out.regions[name] = diff(...r.box);
    }
    return out;
  }, [b64(previewPng), b64(exportPng), regions]);
  await tool.close();
  return result;
}
const boxesAgree = (a, b, tol = 0.02) => !!a && !!b && ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - b[k]) <= tol);
const fmtBox = b => (b ? `x ${(b.x * 100).toFixed(1)}% y ${(b.y * 100).toFixed(1)}% w ${(b.w * 100).toFixed(1)}% h ${(b.h * 100).toFixed(1)}%` : 'not found');

/** Drops a file on Home with a workflow picked, and waits for its card. Returns the new project's id. */
async function dropOnHome(file, workflowName, p = page, alreadyHome = false) {
  const before = new Set((await list()).map(x => x.id));
  if (!alreadyHome) await p.goto(api);
  await p.locator('.ve-drop').waitFor();
  await p.locator('input[aria-label="Choose a video"]').setInputFiles(file);
  await p.getByRole('radio', { name: new RegExp(workflowName) }).click();
  await p.getByRole('button', { name: `Edit it with ${workflowName}` }).click();
  let id;
  for (let i = 0; i < 400 && !id; i++) { id = (await list()).find(x => !before.has(x.id))?.id; if (!id) await sleep(250); }
  if (!id) throw new Error('Check failed: the dropped video never reached the server');
  return id;
}
/** The Home card of one video. */
const cardOf = async (id, p = page) => p.locator(`.ve-vidw[data-id="${id}"]`);

const made = [];
const track = id => { made.push(id); (state.all ??= []).push(id); keepState(); return id; };
let failed = false;
try {
  // =====================================================================================================================
  if (sections.includes('a')) {
    console.log('\na  Home: drop a video with a workflow, watch it edit itself');
    // A run that starts from the beginning starts clean: whatever an earlier run of this suite left behind goes first.
    for (const old of state.all ?? []) await remove(old).catch(() => {});
    state.all = [];
    const dir = join(work, 'sample');
    if (!existsSync(join(dir, 'source.mp4'))) await run(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), 'scripts/make-sample.ts', dir], { cwd: join(repo, 'server') });
    const sample = join(dir, 'why-nobody-replies.mp4');
    if (!existsSync(sample)) writeFileSync(sample, readFileSync(join(dir, 'source.mp4')));

    await page.goto(api);
    await page.locator('.ve-drop').waitFor();
    // Everything the card says while it works is kept, so the steps can be checked afterwards.
    await page.evaluate(() => {
      window.__seen = { aside: [], line: [], pill: [], blue: 0 };
      const push = (list, v) => { if (v && list[list.length - 1] !== v) list.push(v); };
      new MutationObserver(() => {
        const c = document.querySelector('.ve-vidw');
        if (!c) return;
        push(window.__seen.aside, c.querySelector('.ve-vid-m em')?.textContent);
        push(window.__seen.line, c.querySelector('.ve-vid-s')?.textContent);
        push(window.__seen.pill, c.querySelector('.ve-pill')?.textContent);
        window.__seen.blue = Math.max(window.__seen.blue, c.querySelectorAll('.ve-dots i.b').length);
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    const t0 = Date.now();
    const id = state.main = await dropOnHome(sample, 'LinkedIn talking head', page, true);
    track(id);
    check((await toastText()).includes('LinkedIn talking head is editing it below'), 'the toast says the workflow is editing it');
    await page.waitForFunction(() => document.querySelector('.ve-vidw .ve-pill')?.textContent === 'Editing itself', null, { timeout: 240000 });
    timings.sampleImportSeconds = Math.round((Date.now() - t0) / 100) / 10;
    await page.waitForFunction(() => document.querySelectorAll('.ve-vidw .ve-dots i.g').length >= 2, null, { timeout: 120000 });
    await shot('a1-home-editing-itself');
    await page.waitForFunction(() => document.querySelector('.ve-vidw .ve-pill')?.textContent === 'Needs you', null, { timeout: 240000 });
    timings.sampleToNeedsYouSeconds = Math.round((Date.now() - t0) / 100) / 10;
    const seen = await page.evaluate(() => window.__seen);
    const stepsSeen = seen.aside.filter(a => /^Step \d+ of \d+$/.test(a));
    check(stepsSeen.length >= 4 && seen.blue === 1, `the card ticked through the steps live, one at a time (${stepsSeen.join(', ')})`);
    check(seen.line.some(l => /^Cut: \d+s removed/.test(l)) && seen.line.some(l => /^Colour: /.test(l)) && seen.line.some(l => /^Captions: /.test(l)), `each finished step said what it did (${seen.line.filter(l => /: /.test(l)).join(' · ')})`);
    check(seen.pill.includes('Editing itself') && seen.pill[seen.pill.length - 1] === 'Needs you', 'the pill went from "Editing itself" to "Needs you"');

    const ran = await until(id, p => p.status === 'needs-you', 'the video as "needs you"');
    const st = key => ran.steps.find(s => s.key === key);
    check(ran.workflowId === 'wf-linkedin' && ran.cuts.length > 3 && ran.cuts.every(c => c.by === 'workflow'), `the server holds the workflow's cuts (${ran.cuts.length}, all by the workflow)`);
    check(ran.voice.clean && ran.look.lookId === 'warm-studio' && ran.look.correct && !!ran.look.correction, 'voice cleaned, footage corrected (measured), Warm studio');
    check(ran.graphics.length === 3 && ran.captions.on && ran.captions.style === 'clean-line', 'three graphics, captions on in Clean line');
    check(st('music').status === 'waiting' || /sound effect/.test(st('music').summary), `music by style is honest: "${st('music').summary}" (${st('music').status})`);
    const wide = ran.export.files?.['16:9'];
    check(!!wide && exists(wide.file) && st('export').status === 'done', `the wide file was made: ${wide?.file}`);
    check(st('approval').status === 'needs-you' && ran.approval.state === 'not-sent' && ran.schedule.channel === 'LinkedIn', 'approval needs you; LinkedIn is set up for after the yes');
    const mine = await cardOf(id);
    check(await mine.locator('.ve-vid-m em').textContent() === 'For your yes', 'the card says "For your yes"');
    check(await page.locator('.ve-h2 .ve-pill').textContent() === '1 needs you' || /need you/.test(await page.locator('.ve-h2 .ve-pill').textContent()), 'Home counts the videos that need you');
    await quiet();
    await shot('a2-home-needs-you');

    // The file as the workflow made it has no music: its level where the music will sit is the "no music" reference.
    const wideFile = mediaFile(wide.file);
    const info = await probe(wideFile);
    state.noMusicBand = await bandLevel(wideFile, MUSIC_HZ, 0, Math.min(3, info.duration));
    check(Math.abs(info.duration - outOf(ran)) < 0.15 && info.width === 1920 && info.height === 1080 && !!info.audio, `the workflow's file is 1920x1080, ${info.duration.toFixed(2)}s (the cut is ${outOf(ran).toFixed(2)}s), with sound`);
    keepState();
  }

  // =====================================================================================================================
  if (sections.includes('b')) {
    console.log('\nb  The editor: review what the workflow did, then change things by hand');
    const id = state.main;
    let doc = await read(id);
    await page.goto(api);
    const mine = await cardOf(id);
    await mine.getByRole('button', { name: /^Review “/ }).click();
    const first = shared.firstReviewStep(doc.steps, doc.status);
    await page.locator(`.ve-b[data-b=${first === 'cut' ? 'cut' : first}]`).waitFor({ timeout: 20000 });
    check(page.url().endsWith(`#/p/${id}/${first}`), `"Review" opens the editor on the first step that wants a look (${first})`);
    await videoReady();
    for (const key of ['cut', 'voice', 'colour', 'graphics', 'captions']) {
      const title = await rail(key).getAttribute('title');
      if (!/done by the workflow|worth a look/.test(title)) throw new Error(`Check failed: the rail should say ${key} was done by the workflow, it says "${title}"`);
    }
    check(true, 'the rail says Cut, Voice, Colour, Graphics and Captions were done by the workflow');
    check((await rail('export').getAttribute('data-state')) === 'done' && (await rail('approval').getAttribute('data-state')) === 'needs', 'Export is ready and Approval needs you, on the rail');
    await step('cut');
    check(/Done by the workflow|Worth a look/.test(await page.locator('.ve-bh .ve-who').textContent()), 'the Cut bench says whose work it is');
    await shot('b1-editor-cut');

    // The light copy really plays, and skips what was cut.
    await page.locator('.ve-play').click();
    await page.waitForFunction(() => document.querySelector('.ve-frame video').currentTime > 1.2, null, { timeout: 15000 });
    await page.locator('.ve-play').click();
    check(await page.locator('.ve-w[data-now]').count() === 1, 'the light copy plays and the spoken word is marked');

    // Cut two more words, undo, redo.
    const words = page.locator('.ve-script .ve-w[data-i]:not(.is-cut):not(.ve-w--f)');
    const count = await words.count();
    const a = words.nth(count - 4), b = words.nth(count - 3);
    const texts = [await a.textContent(), await b.textContent()];
    await a.click();
    await b.click({ modifiers: ['Shift'] });
    check((await page.locator('.ve-spk em').textContent()) === '2 selected', `two words chosen (${texts.join(' ')})`);
    await page.keyboard.press('Delete');
    check(/2 words cut/.test(await toastText()), 'the toast says 2 words were cut, with Undo');
    await savedOn();
    let now = await until(id, p => p.cuts.length === doc.cuts.length + 1, 'one more cut');
    check(now.cuts.some(c => c.by === 'you' && c.reason === 'manual'), 'the server holds the cut, marked as yours');
    check(/changed by you/.test(await rail('cut').getAttribute('title')) && (await page.locator('.ve-bh .ve-who').textContent()) === 'Changed by you', 'the rail and the bench now say "Changed by you"');
    await page.keyboard.press(`${mod}+z`);
    await savedOn();
    now = await until(id, p => p.cuts.length === doc.cuts.length, 'the cut undone');
    check(true, 'Undo put the two words back, on the server too');
    await page.keyboard.press(`${mod}+Shift+z`);
    await savedOn();
    now = await until(id, p => p.cuts.length === doc.cuts.length + 1, 'the cut again');
    check(true, 'Redo cut them again');

    // Switch a take.
    if (now.takeGroups.length) {
      const group = now.takeGroups[0];
      await page.locator('.ve-takes .ve-link', { hasText: /Show the other/ }).first().click();
      await page.locator('.ve-take').first().getByRole('button', { name: 'Keep this one' }).click();
      await savedOn();
      const after = await until(id, p => JSON.stringify(p.cuts) !== JSON.stringify(now.cuts), 'another take kept');
      const keptNow = t => !after.cuts.some(c => c.reason === 'retake' && c.start <= t.start + 0.01 && c.end >= t.end - 0.01);
      check(group.takes.filter(keptNow).length === 1, `another take is kept now (“${await page.locator('.ve-takes-h').first().textContent()}”)`);
      now = after;
    } else note('this clip had no retakes to switch');
    await quiet();

    // Change the look.
    await step('colour');
    await page.locator('.ve-look', { hasText: 'Cool boardroom' }).click();
    await savedOn();
    now = await until(id, p => p.look.lookId === 'cool-boardroom', 'the Cool boardroom look');
    check((await rail('colour').locator('i').textContent()) === 'Cool boardroom' && (await rail('colour').getAttribute('data-state')) === 'you', 'the look changed to Cool boardroom, and the rail says so');
    await page.getByRole('switch', { name: 'Before and after' }).click().catch(() => {});
    await quiet();
    await shot('b2-colour');

    // Move the name title on the timeline.
    await step('graphics');
    const before = now.graphics.find(g => g.kind === 'title');
    const clip = page.locator('.ve-gclip[data-kind="title"]');
    const box = await clip.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 });
    await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await savedOn();
    now = await until(id, p => p.graphics.find(g => g.kind === 'title').startOut > before.startOut + 0.2, 'the name title moved later');
    const title = now.graphics.find(g => g.kind === 'title');
    check(Math.abs((title.endOut - title.startOut) - (before.endOut - before.startOut)) < 0.02, `the name title moved from ${before.startOut.toFixed(2)}s to ${title.startOut.toFixed(2)}s and kept its length`);
    await quiet();

    // Your own music: a file, uploaded, with "Lower under speech".
    await step('music');
    await page.locator('input[aria-label="Your music file"]').setInputFiles({ name: 'Test tone.wav', mimeType: 'audio/wav', buffer: toneWav(shared, 40) });
    now = await until(id, p => p.audio.some(c => c.kind === 'music'), 'the music clip', 30000);
    const music = now.audio.find(c => c.kind === 'music');
    check(new RegExp(`^projects/${id}/music-[\\w-]+\\.wav$`).test(music.file), `the clip points at a file the server keeps (${music.file}), not at this browser`);
    check(exists(music.file) && exists(`${music.file}.waveform.json`), 'the music file and its drawn sound are in the project folder');
    check(Math.abs(music.duration - 40) < 0.05 && music.name === 'Test tone', 'its length is the file\'s (40s), its name the file\'s');
    if (!music.duck) await page.getByRole('switch', { name: 'Lower under speech' }).click();
    check(await page.getByRole('switch', { name: 'Lower under speech' }).getAttribute('aria-checked') === 'true', '"Lower under speech" is on');
    const drawn = await page.locator('.ve-wave').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
    check(drawn > 200, 'the music track shows its waveform on the timeline');

    // A sound effect at the playhead.
    await page.locator('.ve-chip--sfx').first().click();
    await savedOn();
    now = await until(id, p => p.audio.filter(c => c.kind !== 'music').length >= 1, 'a sound effect');
    check(await page.locator('[data-sfx-row]').count() >= 1, `a sound effect was added (${now.audio.filter(c => c.kind !== 'music').map(c => `${c.name} at ${c.startOut.toFixed(1)}s`).join(', ')})`);
    await quiet();
    await shot('b3-music');

    // Caption style.
    await step('captions');
    await page.getByRole('button', { name: 'Word by word' }).click();
    await savedOn();
    now = await until(id, p => p.captions.style === 'word-by-word', 'word-by-word captions');
    check((await rail('captions').locator('i').textContent()) === 'Word by word', 'captions are now Word by word');
    await quiet();
    await shot('b4-captions');

    // g, first half: a reload loses nothing.
    await page.reload();
    await page.locator('.ve-b[data-b=captions]').waitFor({ timeout: 20000 });
    await videoReady();
    const afterReload = await read(id);
    check(JSON.stringify(afterReload) === JSON.stringify(now), 'after a reload the server holds exactly the same video');
    check((await rail('captions').locator('i').textContent()) === 'Word by word' && (await rail('colour').locator('i').textContent()) === 'Cool boardroom' && (await rail('music').locator('i').textContent()) === 'Test tone', 'and the editor shows the same choices');
    await step('music');
    await page.waitForFunction(() => { const c = document.querySelector('.ve-wave'); if (!c) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true; return false; }, null, { timeout: 15000 });
    check(!/not in the editor|kept in the browser/.test(await page.locator('[data-own-track]').textContent()), 'the music is still there after the reload: it comes from the server, not from this browser');
  }

  // =====================================================================================================================
  /** Opens the editor on one step of a video, in a tab, and waits for the picture. */
  const openEditor = async (id, key, p = page) => {
    await p.goto(`${api}/#/p/${id}/${key}`);
    if (!(await p.locator(`.ve-b[data-b=${key}]`).count())) await p.reload();
    await p.locator(`.ve-b[data-b=${key}]`).waitFor({ timeout: 30000 });
    await videoReady(p);
  };
  const shapeRow = (s, p = page) => p.locator(`.ve-shape[data-shape="${s}"]`);
  /** Two pictures next to each other in one file, for a person to look at: the editor on the left, the finished file on the right. */
  async function sideBySide(left, right, out) {
    const tool = await context.newPage();
    const b64 = f => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
    await tool.setContent(`<body style="margin:0;background:#888;display:flex;gap:6px;align-items:flex-start"><img src="${b64(left)}" style="height:540px"><img src="${b64(right)}" style="height:540px"></body>`);
    await tool.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
    const w = await tool.evaluate(() => document.body.scrollWidth);
    await tool.setViewportSize({ width: w, height: 540 });
    await tool.screenshot({ path: out });
    await tool.close();
  }
  /** Makes the picked shape in the Export step and waits for the server to hold a NEW file for it. */
  async function makeShape(id, shapeId, word, p = page) {
    const before = (await read(id)).export.files?.[shapeId]?.renderedAt;
    const t0 = Date.now();
    await p.getByRole('button', { name: new RegExp(`^Make the ${word} video`) }).click();
    await shapeRow(shapeId, p).locator('.ve-exp-bar').waitFor({ timeout: 20000 });
    return { t0, wait: async (timeout = 600000) => {
      const doc = await until(id, d => d.export.files?.[shapeId] && d.export.files[shapeId].renderedAt !== before, `a new ${word} file`, timeout);
      await shapeRow(shapeId, p).getByRole('link', { name: `Download the ${word} video` }).waitFor({ timeout: 20000 });
      return { doc, seconds: Math.round((Date.now() - t0) / 100) / 10 };
    } };
  }
  /**
   * One frame of the finished file as THIS browser shows it. Safari draws video a little brighter than the numbers in
   * the file (its colour management of video), in the editor and in any player alike, so a fair comparison of colour
   * is the editor's picture next to the file played in the same browser.
   */
  async function fileFrameInBrowser(rel, t, out) {
    const tool = await context.newPage();
    await tool.setViewportSize({ width: 1000, height: 1000 });
    await tool.goto(`${api}/api/health`);
    await tool.setContent(`<body style="margin:0;background:#000"><video id="v" muted playsinline preload="auto" src="${api}/media/${rel}" style="display:block;max-width:960px;max-height:960px"></video></body>`);
    await tool.waitForFunction(() => document.getElementById('v').readyState >= 2, null, { timeout: 30000 });
    await tool.evaluate(t => new Promise(done => { const v = document.getElementById('v'); v.addEventListener('seeked', () => done(), { once: true }); v.currentTime = t; }), t);
    await tool.waitForFunction(() => { const v = document.getElementById('v'); return !v.seeking && v.readyState >= 2; }, null, { timeout: 15000 });
    await tool.waitForTimeout(250);
    await tool.locator('#v').screenshot({ path: out });
    await tool.close();
  }
  /**
   * The preview and the finished file at the same moments: a screenshot of the stage next to the file's frame, played
   * in the same browser (for colour) and taken straight from the file (for where things sit).
   */
  async function lookAlike(doc, rel, name, moments) {
    const results = {};
    for (const [label, tOut, regions] of moments) {
      const at = await seekOut(tOut, doc);
      const pre = join(work, `${name}-${label}-preview.png`), fin = join(work, `${name}-${label}-file.png`), raw = join(work, `${name}-${label}-raw.png`);
      await page.locator('.ve-frame').screenshot({ path: pre });
      await fileFrameInBrowser(rel, at, fin);
      await frameAt(mediaFile(rel), at, raw);
      await sideBySide(pre, fin, join(shots, `full-${name}-${label}.png`));
      const r = await comparePictures(pre, fin, {});
      const geo = await comparePictures(pre, raw, regions);
      r.boxes = geo.boxes;
      r.raw = geo.all.diff;
      results[label] = r;
      note(`${name} ${label} at ${at.toFixed(2)}s: mean difference ${r.all.diff.toFixed(1)} of 255 in this browser (${r.raw.toFixed(1)} against the file's own numbers); ${Object.entries(r.boxes).map(([k, b]) => `${k}: editor ${fmtBox(b.preview)} | file ${fmtBox(b.file)}`).join('; ')}`);
    }
    return results;
  }
  /** Each named box (a white card, the logo tile) sits in the same place, at the same size, in the editor and in the file. */
  const sameBoxes = look => Object.values(look).every(v => Object.values(v.boxes).every(b => boxesAgree(b.preview, b.file)));
  /** A quiet stretch of the finished video (no kept word), as [from, to] in finished-video seconds, and a spoken stretch. */
  function quietAndSpoken(doc) {
    const gone = shared.removedWordIds(doc.transcript.words, doc.cuts, doc.media.duration);
    const kept = doc.transcript.words.filter(w => !gone.has(w.id) && w.end > w.start).map(w => [shared.sourceToOut(w.start, doc.cuts, doc.media.duration), shared.sourceToOut(w.end, doc.cuts, doc.media.duration)]).sort((a, b) => a[0] - b[0]);
    let best = [0, 0];
    for (let i = 0; i < kept.length - 1; i++) if (kept[i + 1][0] - kept[i][1] > best[1] - best[0]) best = [kept[i][1], kept[i + 1][0]];
    const total = outOf(doc);
    if (total - kept[kept.length - 1][1] > best[1] - best[0]) best = [kept[kept.length - 1][1], total];
    if (kept[0][0] > best[1] - best[0]) best = [0, kept[0][0]];
    let run = [kept[0][0], kept[0][1]], longest = run;
    for (const [s, e] of kept.slice(1)) { if (s - run[1] < 0.12) run = [run[0], e]; else run = [s, e]; if (run[1] - run[0] > longest[1] - longest[0]) longest = run; }
    return { quiet: [best[0] + 0.12, best[1] - 0.12], spoken: longest };
  }
  const WHITE = [250, 250, 250];

  if (sections.includes('c')) {
    console.log('\nc  Export: wide, then tall with the framing dragged; the files measured and looked at');
    const id = state.main;
    await openEditor(id, 'export');
    let doc = await read(id);
    check((await shapeRow('16:9').locator('.ve-pill').textContent()) === 'Ready' && (!!doc.export.files['9:16'] || (await shapeRow('9:16').locator('.ve-pill').textContent()) === 'Not made yet'), 'Export lists the shapes: wide is ready (the workflow made it), tall is not made yet');
    const making = await makeShape(id, '16:9', 'wide');
    // One video is made at a time for each project: a second request is refused, and nothing is lost.
    const second = await fetch(`${api}/api/projects/${id}/export`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aspect: '9:16', height: 1080 }) });
    const said = (await second.json().catch(() => ({}))).error;
    check(second.status === 409 && /already|being made/.test(said ?? ''), `a second export while one runs is refused (409: "${said}")`);
    check(await page.getByRole('button', { name: /^Make the wide video/ }).isDisabled() && await shapeRow('9:16').locator('.ve-shape-pick').isDisabled(), 'meanwhile the editor shows the video being made and offers no second one');
    await shot('c1-export-wide-making');
    const wideMade = await making.wait();
    timings.sampleWideExportSeconds = wideMade.seconds;
    doc = wideMade.doc;
    const wide = mediaFile(doc.export.files['16:9'].file);
    const wi = await probe(wide);
    check(wi.width === 1920 && wi.height === 1080, `the wide file is ${wi.width}x${wi.height}`);
    check(Math.abs(wi.duration - outOf(doc)) < 0.15 && Math.abs(wi.videoDuration - outOf(doc)) < 0.15, `it is ${wi.duration.toFixed(2)}s long; the edit is ${outOf(doc).toFixed(2)}s`);
    check(!!wi.audio && Math.abs(wi.audio.duration - outOf(doc)) < 0.15, `it has sound (${wi.audio?.codec}, ${wi.audio?.channels} channels, ${wi.audio?.duration.toFixed(2)}s)`);
    const loud = await loudness(wide);
    check(Math.abs(loud.lufs + 16) <= 1.5 && loud.peak <= -0.5, `loudness ${loud.lufs} LUFS (aim −16), peak ${loud.peak} dB`);
    const { quiet: q, spoken } = quietAndSpoken(doc);
    const inPause = await bandLevel(wide, MUSIC_HZ, q[0], q[1]);
    const inSpeech = await bandLevel(wide, MUSIC_HZ, spoken[0], spoken[1]);
    const whole = await bandLevel(wide, MUSIC_HZ, 0, wi.duration);
    check(whole > state.noMusicBand + 15 && inPause > state.noMusicBand + 15, `the music is in the mix: its 12 kHz tone is at ${inPause.toFixed(1)} dB in a pause (${q.map(x => x.toFixed(2)).join('–')}s); the same video without music had ${state.noMusicBand.toFixed(1)} dB there`);
    note(`under speech (${spoken.map(x => x.toFixed(2)).join('–')}s) the tone is at ${inSpeech.toFixed(1)} dB, in the pause ${inPause.toFixed(1)} dB`);
    state.duck = { inPause, inSpeech };
    check(inSpeech < inPause - 2, `"Lower under speech" is heard in the file: the music is ${(inPause - inSpeech).toFixed(1)} dB lower while someone speaks`);

    // The preview and the file, side by side, at the same moments.
    const intro = doc.graphics.find(g => g.kind === 'intro'), title = doc.graphics.find(g => g.kind === 'title');
    const line = doc.captions.lines.map(l => ({ l, s: shared.sourceToOut(l.start, doc.cuts, doc.media.duration), e: shared.sourceToOut(l.end, doc.cuts, doc.media.duration) })).filter(x => x.e - x.s > 0.5 && x.s > intro.endOut + 0.1).pop();
    const capWord = doc.transcript.words.find(w => w.id === line.l.wordIds[1]);
    const capAt = shared.sourceToOut((capWord.start + capWord.end) / 2, doc.cuts, doc.media.duration);
    state.moments = { intro: (intro.startOut + intro.endOut) / 2, title: title.startOut + 2, caption: capAt };
    const moments = [
      ['intro', state.moments.intro, {}],
      ['title', state.moments.title, { card: { colour: WHITE, tol: 14, within: [0, 0.55, 0.7, 1] }, logo: { colour: WHITE, tol: 14, within: [0.7, 0, 1, 0.25] } }],
      ['caption', state.moments.caption, {}],
    ];
    const wideLook = await lookAlike(doc, doc.export.files['16:9'].file, 'c-wide', moments);
    state.wideLook = Object.fromEntries(Object.entries(wideLook).map(([k, v]) => [k, v.all.diff]));
    for (const [k, v] of Object.entries(wideLook)) check(Math.abs(v.ratio[0] - v.ratio[1]) < 0.01 && v.all.diff < 9, `wide, ${k}: the editor's picture and the file's frame agree (difference ${v.all.diff.toFixed(1)} of 255)`);

    check(sameBoxes(wideLook), 'wide: the name title and the logo sit in the same place, at the same size, in the editor and in the file (within 2% of the frame)');

    // Tall, with the framing dragged.
    await shapeRow('9:16').locator('.ve-shape-pick').click();
    await page.locator('.ve-frame.is-crop[data-shape="9:16"]').waitFor();
    const drag = await page.locator('.ve-cropdrag').boundingBox();
    await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(drag.x + drag.width / 2 + 60, drag.y + drag.height * 0.4, { steps: 6 });
    await page.mouse.up();
    await savedOn();
    doc = await until(id, d => d.export.aspect === '9:16' && d.export.cropX < 0.45 && d.export.followFace === false, 'the tall shape with your own framing');
    check(true, `the picture was dragged: the tall video keeps the part around ${(doc.export.cropX * 100).toFixed(0)}% from the left`);
    await quiet();
    const tallMaking = await makeShape(id, '9:16', 'tall');
    const tallMade = await tallMaking.wait();
    timings.sampleTallExportSeconds = tallMade.seconds;
    doc = tallMade.doc;
    const tall = mediaFile(doc.export.files['9:16'].file);
    const ti = await probe(tall);
    check(ti.width === 1080 && ti.height === 1920 && Math.abs(ti.duration - outOf(doc)) < 0.15 && !!ti.audio, `the tall file is ${ti.width}x${ti.height}, ${ti.duration.toFixed(2)}s, with sound`);
    check(exists(doc.export.files['16:9'].file) && doc.export.files['16:9'].file !== doc.export.files['9:16'].file, 'the wide file is still there next to it: one file for each shape');
    const tl = await loudness(tall);
    check(Math.abs(tl.lufs + 16) <= 1.5, `tall loudness ${tl.lufs} LUFS`);
    const tallLook = await lookAlike(doc, doc.export.files['9:16'].file, 'c-tall', [
      ['intro', state.moments.intro, {}],
      ['title', state.moments.title, { card: { colour: WHITE, tol: 14, within: [0, 0.55, 1, 1] }, logo: { colour: WHITE, tol: 14, within: [0.5, 0, 1, 0.2] } }],
      ['caption', state.moments.caption, {}],
    ]);
    for (const [k, v] of Object.entries(tallLook)) check(Math.abs(v.ratio[0] - v.ratio[1]) < 0.01 && v.all.diff < 9, `tall, ${k}: the editor's picture and the file's frame agree (difference ${v.all.diff.toFixed(1)} of 255)`);
    check(sameBoxes(tallLook), 'tall: the name title and the logo sit in the same place, at the same size, in the editor and in the file');
    await shapeRow('9:16').getByRole('button', { name: 'Play it' }).click();
    await page.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2, null, { timeout: 20000 });
    check(Math.abs(await page.evaluate(() => { const v = document.querySelector('.ve-exp-video'); return v.videoWidth / v.videoHeight; }) - 9 / 16) < 0.01, 'the tall file plays in the editor, in its own shape');
    await shot('c2-export-tall-ready');
    await shapeRow('9:16').getByRole('button', { name: 'Close' }).click();
    // Back to wide: it is what goes to approval and LinkedIn.
    await shapeRow('16:9').locator('.ve-shape-pick').click();
    await savedOn();
    await until(id, d => d.export.aspect === '16:9', 'the wide shape again');
    await quiet();
    keepState();
  }

  // =====================================================================================================================
  if (sections.includes('d')) {
    console.log('\nd  Approval: sent with no Slack, the approver on a phone, notes, send again, approve');
    const id = state.main;
    await openEditor(id, 'schedule');
    // A set day first, so the yes schedules it for a day and a time.
    await page.getByRole('button', { name: 'On a set day' }).click();
    await savedOn();
    let doc = await until(id, d => d.schedule.when === 'weekly', 'a set day');
    const slot = shared.nextSlot(new Date(), doc.schedule.day, doc.schedule.time);
    check(await page.locator('.ve-bh .ve-h').textContent() === `Posts ${shared.whenDay(slot)}` && (await page.locator('.ve-chan[data-channel="LinkedIn"] .ve-pill').textContent()) === 'Not connected yet', `Schedule: ${shared.whenLong(slot)}, and LinkedIn says "Not connected yet"`);
    await quiet();
    await step('approval');
    await page.locator('.ve-b[data-approval=not-sent]').waitFor();
    await page.getByLabel('Who approves').fill('Emma Clarke');
    await page.locator('.ve-apwho .ve-chip', { hasText: 'Slack' }).click().catch(() => {});
    await savedOn();
    await quiet();
    await page.getByRole('button', { name: 'Send for approval' }).click();
    await page.locator('.ve-b[data-approval=sent]').waitFor({ timeout: 15000 });
    const sentToast = await toastText();
    doc = await until(id, d => d.approval.state === 'sent' && !!d.approval.delivery, 'the request as sent');
    check(doc.approval.delivery.sent === false && doc.approval.via === 'slack' && !!doc.approval.token, `the server says plainly that Slack did not get it (${JSON.stringify(doc.approval.delivery)})`);
    check(/Not sent to Slack/.test(sentToast) && (await page.locator('.ve-when.is-wait').getAttribute('data-delivery')) === 'none' && /Not sent to Slack/.test(await page.locator('.ve-when.is-wait .ve-pill').textContent()), `and so does the editor: "${sentToast.replace(/Undo$/, '')}"`);
    const link = await page.getByLabel('Approval link').inputValue();
    check(link.endsWith(`#/approve/${id}/${doc.approval.token}`) && link.startsWith(api), `it gives the link to pass on (${link.replace(api, '')})`);
    check((await rail('approval').locator('i').textContent()) === 'Pass the link on' && (await page.locator('.ve-btn--ink:visible').count()) === 1 && (await page.locator('.ve-btn--ink:visible').textContent()) === 'Copy the link', 'the rail says "Pass the link on"; the one ink button copies the link');
    await quiet();
    await shot('d1-approval-not-sent-to-slack');

    const phone = await context.newPage();
    watch(phone, 'approver');
    await phone.setViewportSize({ width: 375, height: 800 });
    await phone.goto(link);
    await phone.locator('.ve-ap-h1').waitFor({ timeout: 20000 });
    await phone.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2, null, { timeout: 30000 });
    const narrow = () => phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ve-ap *')].every(el => el.getBoundingClientRect().right <= innerWidth + 0.5));
    check(await phone.locator('.ve-ap-h1').textContent() === 'For your yes, Emma' && await narrow() && await phone.locator('.ve-top, .ve-rail, .ve-tl').count() === 0, 'the approval page opens on a 375 px phone, with nothing of the editor and nothing off the edge');
    const src = await phone.evaluate(() => document.querySelector('.ve-exp-video').currentSrc);
    check(src.includes(doc.export.files['16:9'].file), 'it shows the finished wide file, not the editor\'s preview');
    await phone.evaluate(() => { const v = document.querySelector('.ve-exp-video'); v.muted = true; return v.play(); });
    await phone.waitForFunction(() => document.querySelector('.ve-exp-video').currentTime > 0.8, null, { timeout: 20000 });
    await phone.evaluate(() => document.querySelector('.ve-exp-video').pause());
    check(Math.abs(await phone.evaluate(() => document.querySelector('.ve-exp-video').duration) - outOf(doc)) < 0.15, 'the finished file plays on the phone, at its full length');
    check((await phone.locator('.ve-when h4').textContent()).startsWith(`Posts to LinkedIn on ${shared.whenDay(slot).split(' ')[0]}`), `it says where and when it posts ("${await phone.locator('.ve-when h4').textContent()}")`);
    await shot('d2-approve-phone', phone);

    await phone.getByRole('button', { name: 'Ask for changes' }).click();
    const pinAt = async t => phone.evaluate(t => new Promise(done => { const v = document.querySelector('.ve-exp-video'); v.addEventListener('seeked', done, { once: true }); v.currentTime = t; }), t);
    await pinAt(3.2);
    await phone.locator('.ve-ap-pin .ve-chip', { hasText: 'Pin to 0:03' }).waitFor();
    await phone.getByLabel('What should change').fill('Make the name bigger');
    await phone.getByRole('button', { name: 'Add another' }).click();
    await pinAt(8.2);
    await phone.locator('.ve-ap-pin .ve-chip', { hasText: 'Pin to 0:08' }).waitFor();
    await phone.getByLabel('What should change').fill('This pause is too long');
    await phone.locator('.ve-btn--ink').scrollIntoViewIfNeeded();
    await shot('d3-approve-phone-asking', phone);
    await phone.getByRole('button', { name: 'Send 2 notes' }).click();
    await phone.locator('.ve-when.is-wait').waitFor({ timeout: 15000 });
    check((await phone.locator('.ve-when h4').textContent()) === 'Your notes are with the team', 'two notes pinned to moments of the video were sent');

    await page.bringToFront();
    await page.locator('.ve-b[data-approval=changes-asked]').waitFor({ timeout: 15000 });
    doc = await until(id, d => d.approval.state === 'changes-asked', 'the notes');
    check(doc.status === 'needs-you' && doc.approval.notes.length === 2 && Math.abs(doc.approval.notes[0].tOut - 3.2) < 0.05 && Math.abs(doc.approval.notes[1].tOut - 8.2) < 0.05, 'the server holds both notes with their times, and the video needs you');
    check(await page.locator('button.ve-noteb').count() === 2 && await page.locator('.ve-bh .ve-h').textContent() === 'Emma asked for changes' && (await page.locator('.ve-b .ve-pill').first().textContent()) === 'Needs you' && (await rail('approval').getAttribute('data-state')) === 'needs', 'the editor shows the notes without a reload, and "Needs you"');
    await page.locator('button.ve-noteb').nth(1).click();
    const want = shared.outToSource(8.2, doc.cuts, doc.media.duration);
    await page.waitForFunction(t => Math.abs(document.querySelector('.ve-stage video').currentTime - t) < 0.08, want, { timeout: 8000 });
    check(true, `clicking the second note jumps the video to its moment (0:08 of the finished video, ${want.toFixed(2)}s of the recording)`);
    await shot('d4-approval-changes-asked');

    await page.getByRole('button', { name: 'Send again for approval' }).click();
    await page.locator('.ve-b[data-approval=sent]').waitFor({ timeout: 15000 });
    const link2 = await page.getByLabel('Approval link').inputValue();
    await phone.bringToFront();
    await phone.reload();
    await phone.locator('.ve-ap-note h2').waitFor({ timeout: 15000 });
    check(link2 !== link && await phone.locator('.ve-ap-note h2').textContent() === 'This request is not open any more', 'sending again closes the old link');
    await phone.goto(link2);
    await phone.reload();
    await phone.getByRole('button', { name: 'Approve' }).waitFor({ timeout: 20000 });
    await phone.getByRole('button', { name: 'Approve' }).click();
    await phone.locator('.ve-when.is-ok').waitFor({ timeout: 15000 });
    const when = shared.whenLong(slot);
    check(await phone.locator('.ve-when h4').textContent() === when && (await phone.locator('.ve-when .ve-pill').textContent()) === 'Scheduled', `after Approve the phone shows the day and time (${when})`);
    check((await phone.locator('.ve-when p').textContent()).includes('LinkedIn is not connected yet') && await narrow(), 'and is honest that LinkedIn is not connected yet');
    await shot('d5-approve-phone-approved', phone);
    await page.bringToFront();
    await page.locator('.ve-b[data-approval=approved]').waitFor({ timeout: 15000 });
    doc = await until(id, d => d.status === 'scheduled', 'the video as scheduled');
    check(doc.approval.state === 'approved' && doc.schedule.state === 'scheduled' && new Date(doc.schedule.posts[0].at).getTime() === slot.getTime(), `the server scheduled it for ${doc.schedule.posts[0].at}`);
    check(await page.locator('.ve-when h4').textContent() === when && await page.locator('.ve-top .ve-pill--violet').textContent() === `Scheduled · ${shared.whenShort(slot)}`, 'the editor shows the same day and time, in the bench and in the top bar');
    await shot('d6-approval-approved');
    // Taking back the yes is refused once a post has gone out; before that it is allowed. Here nothing has gone out: it stays.
    await phone.close();
    keepState();
  }

  // =====================================================================================================================
  if (sections.includes('e')) {
    console.log('\ne  Schedule: a channel that is not connected waits; "I posted it myself"; Home');
    const id = state.main;
    await openEditor(id, 'schedule');
    await page.locator('.ve-b[data-schedule=scheduled]').waitFor();
    // Make it due now: "as soon as approved" on an approved video means this minute.
    if ((await read(id)).schedule.when !== 'weekly') { await page.getByRole('button', { name: 'On a set day' }).click(); await savedOn(); await until(id, d => d.schedule.when === 'weekly' && new Date(d.schedule.posts[0].at) > new Date(), 'a set day'); await quiet(); }
    await page.getByRole('button', { name: 'As soon as approved' }).click();
    await savedOn();
    let doc = await until(id, d => d.schedule.when === 'approved' && d.schedule.posts?.[0] && new Date(d.schedule.posts[0].at).getTime() <= Date.now() + 1000, 'a post that is due now', 20000);
    await sleep(7000); // the scheduler looks every 2 seconds in this run
    doc = await read(id);
    const post = doc.schedule.posts[0];
    check(post.state === 'scheduled' && !post.error && doc.status === 'scheduled', `its time has come and LinkedIn is not connected: the post waits, it is not marked as failed (${JSON.stringify(post)})`);
    const li = page.locator('.ve-post[data-channel="LinkedIn"]');
    check((await li.locator('.ve-pill').textContent()) === 'Scheduled' && (await li.locator('.ve-post-n').textContent()).includes('LinkedIn is not connected yet, so this waits here'), 'the editor says it waits here because LinkedIn is not connected');
    await quiet();
    await shot('e1-schedule-waiting');
    // Home: Scheduled.
    const home = await context.newPage();
    watch(home, 'home');
    await home.goto(api);
    const mine = await cardOf(id, home);
    await mine.waitFor();
    const chip = text => home.locator('.ve-filters .ve-chip', { hasText: text });
    check(await mine.getAttribute('data-status') === 'scheduled' && /Scheduled/.test(await mine.locator('.ve-pill').textContent()) && (await chip('Scheduled').textContent()).endsWith('1'), `Home shows it as scheduled ("${await mine.locator('.ve-pill').textContent()}")`);

    await li.getByRole('button', { name: 'I posted it myself' }).click();
    await page.locator('.ve-b[data-schedule=posted]').waitFor({ timeout: 15000 });
    doc = await until(id, d => d.status === 'posted', 'the video as posted');
    check(doc.schedule.posts[0].state === 'posted' && Date.now() - new Date(doc.schedule.posts[0].at).getTime() < 20000, `"I posted it myself" marks it posted on the server, with the time (${doc.schedule.posts[0].at})`);
    check(await page.locator('.ve-bh .ve-h').textContent() === 'Posted' && await rail('schedule').locator('i').textContent() === 'Posted' && await page.locator('.ve-top .ve-pill--green').textContent() === 'Posted', 'the editor says Posted in the bench, on the rail and in the top bar');
    await shot('e2-schedule-posted');
    // The yes cannot be taken back after a post went out.
    const cancel = await fetch(`${api}/api/projects/${id}/approval/cancel`, { method: 'POST' });
    const cancelSaid = (await cancel.json().catch(() => ({}))).error;
    check(cancel.status === 409 && (await read(id)).approval.state === 'approved', `taking back the yes after a post went out is refused (409: "${cancelSaid}")`);
    // Home follows without a reload.
    await home.bringToFront();
    await home.locator(`.ve-vidw[data-status=posted]`).waitFor({ timeout: 15000 });
    check(/Posted/.test(await mine.locator('.ve-pill').textContent()) && (await chip('Posted').textContent()).endsWith('1') && (await chip('Scheduled').textContent()).endsWith('0') && (await chip('Needs you').textContent()).endsWith('0'), 'Home moved the card to Posted without a reload, and the filter counts follow');
    await chip('Scheduled').click();
    check(await home.locator('.ve-vid').count() === 0, 'the Scheduled filter is empty now');
    await chip('Posted').click();
    check(await home.locator('.ve-vid').count() === 1, 'the Posted filter shows the video');
    await shot('e3-home-posted', home);
    await chip('All').click();
    await home.close();
    await page.bringToFront();
    keepState();
  }

  // =====================================================================================================================
  if (sections.includes('g')) {
    console.log('\ng  Reloads lose nothing; two windows on one video never overwrite each other silently');
    const id = state.main;
    await openEditor(id, 'colour');
    const before = await read(id);
    await page.reload();
    await page.locator('.ve-b[data-b=colour]').waitFor({ timeout: 20000 });
    await videoReady();
    await sleep(1500);
    const after = await read(id);
    check(JSON.stringify(after) === JSON.stringify(before), 'a reload after approval and posting changes nothing on the server (nothing is saved back by just opening)');
    check((await rail('schedule').locator('i').textContent()) === 'Posted' && (await rail('colour').locator('i').textContent()) === 'Cool boardroom' && (await rail('music').locator('i').textContent()) === 'Test tone', 'and the editor shows the same video: look, music, posted');

    const other = await context.newPage();
    watch(other, 'second window');
    await openEditor(id, 'colour', other);
    // The second window's save is held on its way, so the first window's change lands first.
    let release;
    const held = new Promise(r => { release = r; });
    let heldOne = false;
    await other.route(`**/api/projects/${id}`, async route => {
      if (route.request().method() === 'PUT' && !heldOne) { heldOne = true; await held; }
      await route.continue();
    });
    await other.locator('.ve-look', { hasText: 'Warm studio' }).click();           // second window: Warm studio (held)
    await other.waitForFunction(() => document.querySelector('.ve-save')?.textContent !== 'Saved', null, { timeout: 5000 }).catch(() => {});
    await sleep(1600);
    await page.bringToFront();
    await step('captions');
    await page.getByRole('button', { name: 'Clean line' }).click();                  // first window: Clean line captions
    await savedOn();
    const first = await until(id, d => d.captions.style === 'clean-line', 'the first window\'s change');
    check(first.look.lookId === 'cool-boardroom', 'the first window saved its change (Clean line captions); the look is still Cool boardroom on the server');
    release();
    await other.bringToFront();
    await other.waitForFunction(() => /changed in another window/.test(document.querySelector('.ve-toast.is-on')?.textContent ?? ''), null, { timeout: 15000 });
    const told = await toastText(other);
    await sleep(1500);
    const kept = await read(id);
    check(kept.look.lookId === 'cool-boardroom' && kept.captions.style === 'clean-line', 'the second window\'s older copy did NOT overwrite it: the server still holds the first window\'s version');
    check(/changed in another window/.test(told) && /Bring mine back/.test(told), `the second window is told plainly: "${told}"`);
    check((await rail('colour', other).locator('i').textContent()) === 'Cool boardroom' && (await rail('captions', other).locator('i').textContent()) === 'Clean line', 'and now shows the version that was kept');
    await shot('g1-second-window-told', other);
    await other.locator('.ve-toast.is-on button', { hasText: 'Bring mine back' }).click();
    await savedOn(other);
    const mineBack = await until(id, d => d.look.lookId === 'warm-studio', 'the second window\'s version, brought back on purpose');
    check(mineBack.look.lookId === 'warm-studio', '"Bring mine back" puts the second window\'s change back, this time on purpose');
    await page.bringToFront();
    await page.waitForFunction(() => document.querySelector('.ve-step[data-step="colour"] i')?.textContent === 'Warm studio', null, { timeout: 15000 });
    check(true, 'the first window follows to the newest version without a reload');
    await other.close();
    await quiet();
  }

  // =====================================================================================================================
  if (sections.includes('f')) {
    console.log('\nf  Repurpose to Reels 9:16, then delete the versions');
    const id = state.main;
    await openEditor(id, 'repurpose');
    await page.locator('.ve-repc').first().waitFor();
    const rc = c => page.locator(`.ve-repc[data-channel="${c}"]`);
    check((await rc('Reels 9:16').locator('small').textContent()).startsWith('Runs the Reels 9:16 workflow:'), 'Repurpose offers Reels 9:16 and says its workflow will edit it');
    if (await rc('Reels 9:16').locator('.ve-pill').textContent() !== 'Picked') await rc('Reels 9:16').locator('.ve-repc-pick').click();
    for (const c of ['YouTube Shorts', 'YouTube']) if (await rc(c).count() && await rc(c).locator('.ve-pill').textContent() === 'Picked') await rc(c).locator('.ve-repc-pick').click();
    const t0 = Date.now();
    await page.getByRole('button', { name: 'Make 1 version' }).click();
    await rc('Reels 9:16').locator('.ve-pill', { hasText: 'Editing itself' }).waitFor({ timeout: 20000 });
    let sibId;
    for (let i = 0; i < 80 && !sibId; i++) { sibId = (await list()).find(x => x.parentId === id)?.id; if (!sibId) await sleep(250); }
    track(sibId);
    state.sibling = sibId;
    // While the version edits itself, an export of it is refused.
    const early = await fetch(`${api}/api/projects/${sibId}/export`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aspect: '9:16', height: 1080 }) });
    const earlySaid = (await early.json().catch(() => ({}))).error ?? '';
    check(early.status === 409 && /editing itself/.test(earlySaid), `an export asked for while the version edits itself is refused (409: "${earlySaid}")`);
    await shot('f1-repurpose-editing-itself');
    await rc('Reels 9:16').locator('.ve-pill', { hasText: 'Needs you' }).waitFor({ timeout: 300000 });
    timings.sampleRepurposeSeconds = Math.round((Date.now() - t0) / 100) / 10;
    const main = await read(id);
    const sib = await until(sibId, d => d.status === 'needs-you', 'the version as "needs you"');
    check(sib.parentId === id && sib.channel === 'Reels 9:16' && sib.workflowId === 'wf-reels' && sib.media.file === main.media.file, 'the version shares the recording and was edited by the Reels workflow');
    const tallFile = sib.export.files?.['9:16'];
    check(sib.export.aspect === '9:16' && !!tallFile && exists(tallFile.file), `it ends on "Needs you" with a tall file (${tallFile?.file})`);
    const ti = await probe(mediaFile(tallFile.file));
    check(ti.width === 1080 && ti.height === 1920 && Math.abs(ti.duration - outOf(sib)) < 0.15 && !!ti.audio, `that file is ${ti.width}x${ti.height}, ${ti.duration.toFixed(2)}s (its own cut is ${outOf(sib).toFixed(2)}s), with sound`);
    check(await rail('repurpose').locator('i').textContent() === '1 version', 'the rail counts 1 version');
    await quiet();
    await shot('f2-repurpose-made');
    await page.getByRole('button', { name: 'Open the Reels 9:16 version' }).click();
    await page.waitForFunction(s => location.hash.includes(s), sibId);
    await videoReady();
    await step('export');
    check(await page.locator('.ve-frame.is-crop[data-shape="9:16"]').count() === 1 && (await shapeRow('9:16').locator('.ve-pill').textContent()) === 'Ready', 'the version opens as its own video, tall and ready');
    await shot('f3-version-export');

    // Delete the version: the original still plays.
    await page.goto(api);
    await page.reload();
    const sibCard = page.locator(`.ve-vidw`, { has: page.locator('.ve-vid-ch', { hasText: 'Reels 9:16' }) });
    await sibCard.waitFor({ timeout: 15000 });
    check(await page.locator('.ve-vid').count() >= 2, 'Home shows both versions');
    await shot('f4-home-versions');
    await sibCard.locator('.ve-vid-x').click();
    for (let i = 0; i < 80; i++) { if (!(await list()).some(x => x.id === sibId)) break; await sleep(250); }
    check(!(await list()).some(x => x.id === sibId), 'the version was removed once its Undo had gone');
    check(exists(main.media.file) && exists(main.media.proxy) && exists(main.export.files['16:9'].file) && !exists(tallFile.file), 'the recording and the original\'s files are still there; the version\'s own file is gone');
    await openEditor(id, 'cut');
    await page.locator('.ve-play').click();
    await page.waitForFunction(() => document.querySelector('.ve-frame video').currentTime > 0.6, null, { timeout: 15000 });
    await page.locator('.ve-play').click();
    check(true, 'the original still opens and plays');
    // Delete the original too: now the media goes.
    await page.goto(api);
    await page.reload();
    const mainCard = await cardOf(id);
    await mainCard.locator('.ve-vid-x').click();
    for (let i = 0; i < 80; i++) { if (!(await list()).some(x => x.id === id)) break; await sleep(250); }
    await sleep(500);
    check(!(await list()).some(x => x.id === id) && !exists(main.media.file) && !exists(`projects/${id}`), 'with the original removed too, the recording and its whole folder are gone from the disk');
    state.main = null;
    keepState();
  }

  // =====================================================================================================================
  if (sections.includes('r')) {
    console.log('\nr  A real spoken clip (45 s of a public-domain address, uneven frame rate, one sound channel)');
    const t0 = Date.now();
    const id = track(await dropOnHome(REAL_CLIP, 'LinkedIn talking head'));
    state.real = id;
    const mine = await cardOf(id);
    await mine.locator('.ve-pill', { hasText: 'Needs you' }).waitFor({ timeout: 600000 });
    timings.realClipToNeedsYouSeconds = Math.round((Date.now() - t0) / 100) / 10;
    let doc = await until(id, d => d.status === 'needs-you', 'the real clip as "needs you"');
    const words = doc.transcript.words.filter(w => w.text.trim());
    check(words.length > 80 && doc.transcript.language === 'en', `it was heard: ${words.length} words in English ("${words.slice(0, 9).map(w => w.text).join(' ')}…")`);
    const wide = doc.export.files?.['16:9'];
    check(!!wide && exists(wide.file), 'the workflow made its wide file');
    const info = await probe(mediaFile(wide.file));
    check(Math.abs(info.duration - outOf(doc)) < 0.15 && !!info.audio && Math.abs(info.audio.duration - outOf(doc)) < 0.15, `the file is ${info.width}x${info.height}, ${info.duration.toFixed(2)}s; the edit is ${outOf(doc).toFixed(2)}s of a ${doc.media.duration.toFixed(1)}s recording`);
    const loud = await loudness(mediaFile(wide.file));
    check(Math.abs(loud.lufs + 16) <= 1.5, `loudness ${loud.lufs} LUFS, peak ${loud.peak} dB`);
    await mine.getByRole('button', { name: /^Review “/ }).click();
    await page.locator('.ve-b').first().waitFor({ timeout: 20000 });
    await videoReady();
    await step('export');
    const line = doc.captions.lines.map(l => ({ l, s: shared.sourceToOut(l.start, doc.cuts, doc.media.duration), e: shared.sourceToOut(l.end, doc.cuts, doc.media.duration) })).filter(x => x.e - x.s > 1 && x.s > 12)[0];
    const title = doc.graphics.find(g => g.kind === 'title');
    const look = await lookAlike(doc, wide.file, 'r-real', [
      ['title', title.startOut + 2, {}],
      ['caption', (line.s + line.e) / 2, {}],
    ]);
    for (const [k, v] of Object.entries(look)) check(v.all.diff < 12, `real clip, ${k}: the editor's picture and the file's frame agree (difference ${v.all.diff.toFixed(1)} of 255)`);
    // One cut by hand, and the file made again matches the new length.
    await step('cut');
    const live = page.locator('.ve-script .ve-w[data-i]:not(.is-cut):not(.ve-w--f)');
    const n = await live.count();
    await live.nth(n - 6).click();
    await live.nth(n - 2).click({ modifiers: ['Shift'] });
    await page.keyboard.press('Delete');
    await savedOn();
    doc = await until(id, d => d.cuts.some(c => c.by === 'you'), 'a cut by hand');
    await quiet();
    await step('export');
    const again = await (await makeShape(id, '16:9', 'wide')).wait();
    timings.realClipExportSeconds = again.seconds;
    const info2 = await probe(mediaFile(again.doc.export.files['16:9'].file));
    check(Math.abs(info2.duration - outOf(again.doc)) < 0.15 && info2.duration < info.duration - 0.3, `after a cut by hand the new file is ${info2.duration.toFixed(2)}s (the edit: ${outOf(again.doc).toFixed(2)}s)`);
    await shot('r1-real-clip-export');
    await quiet();
    // A track that is added and then removed does not stay on the disk: it goes when the video is closed.
    await step('music');
    await page.locator('input[aria-label="Your music file"]').setInputFiles({ name: 'Short tone.wav', mimeType: 'audio/wav', buffer: toneWav(shared, 6) });
    const withTrack = await until(id, d => d.audio.some(c => c.kind === 'music'), 'the music clip', 30000);
    const trackFile = withTrack.audio.find(c => c.kind === 'music').file;
    await quiet();
    await page.locator('[data-own-track]').getByRole('button', { name: 'Remove' }).click();
    await savedOn();
    await until(id, d => !d.audio.some(c => c.kind === 'music'), 'the music removed');
    check(exists(trackFile), 'a removed track is still on the disk while the video is open, so Undo can bring it back');
    await page.locator('.ve-nav button', { hasText: 'Home' }).click();
    await page.locator('.ve-drop').waitFor();
    for (let i = 0; i < 40 && exists(trackFile); i++) await sleep(250);
    check(!exists(trackFile) && !exists(`${trackFile}.waveform.json`), 'once the video is closed the removed track and its drawn sound are deleted from the disk');
  }

  // =====================================================================================================================
  if (sections.includes('h')) {
    console.log('\nh  A long talk (18:53, a noisy room)');
    // With KEEP=1 a talk that an earlier run already brought in is used again: bringing it in takes half an hour.
    const kept = state.long ? await read(state.long).catch(() => null) : null;
    let id, mine;
    if (kept?.status === 'needs-you') {
      id = state.long;
      await page.goto(api);
      await page.reload();
      mine = await cardOf(id);
      await mine.waitFor({ timeout: 20000 });
      note(`using the talk an earlier run brought in (${id})`);
    } else {
      const t0 = Date.now();
      id = track(await dropOnHome(LONG_CLIP, 'LinkedIn talking head'));
      state.long = id;
      keepState();
      mine = await cardOf(id);
      await mine.locator('.ve-pill', { hasText: /Editing itself|Needs you/ }).waitFor({ timeout: 1500000 });
      timings.longImportSeconds = Math.round((Date.now() - t0) / 1000);
      await shot('h1-home-long-editing-itself');
      // Home must stay usable while it works.
      const tHome = Date.now();
      await page.locator('.ve-filters .ve-chip', { hasText: 'Needs you' }).click();
      await page.locator('.ve-filters .ve-chip', { hasText: 'All' }).click();
      timings.longHomeClickMs = Date.now() - tHome;
      await mine.locator('.ve-pill', { hasText: 'Needs you' }).waitFor({ timeout: 3000000 });
      timings.longToNeedsYouSeconds = Math.round((Date.now() - t0) / 1000);
    }
    let doc = await until(id, d => d.status === 'needs-you', 'the long talk as "needs you"');
    const words = doc.transcript.words.length;
    check(doc.media.duration > 1100 && words > 1500, `the server holds ${(doc.media.duration / 60).toFixed(1)} minutes and ${words} words, ${doc.cuts.length} cuts`);
    const made = doc.export.files?.['16:9'];
    check(!!made && exists(made.file), 'the workflow made its file');
    const info = await probe(mediaFile(made.file));
    check(Math.abs(info.duration - outOf(doc)) < 0.15, `the file is ${info.width}x${info.height}, ${(info.duration / 60).toFixed(2)} min; the edit is ${(outOf(doc) / 60).toFixed(2)} min (difference ${(info.duration - outOf(doc)).toFixed(3)}s)`);

    const tOpen = Date.now();
    await mine.getByRole('button', { name: /^Review “/ }).click();
    await page.locator('.ve-b').first().waitFor({ timeout: 60000 });
    await videoReady();
    timings.longOpenMs = Date.now() - tOpen;
    const tScript = Date.now();
    await step('cut');
    await page.locator('.ve-script .ve-w[data-i]').first().waitFor({ timeout: 60000 });
    timings.longScriptShownMs = Date.now() - tScript;
    // Scroll the script to its end and back: how long the slowest frame took.
    const scroll = await page.evaluate(async () => {
      const el = [...document.querySelectorAll('.ve-script, .ve-bb')].find(e => e.scrollHeight > e.clientHeight + 200) ?? document.scrollingElement;
      let worst = 0, last = performance.now(), frames = 0;
      const total = el.scrollHeight - el.clientHeight;
      await new Promise(done => {
        const tick = () => {
          const now = performance.now(); worst = Math.max(worst, now - last); last = now; frames++;
          el.scrollTop = Math.min(total, el.scrollTop + Math.max(40, total / 90));
          if (el.scrollTop >= total - 1 || frames > 400) done(); else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      el.scrollTop = 0;
      return { worst: Math.round(worst), frames, total, words: document.querySelectorAll('.ve-script .ve-w').length };
    });
    timings.longScrollWorstFrameMs = scroll.worst;
    check(scroll.total > 1000 && scroll.worst < 250, `the script scrolls end to end (${scroll.total}px, ${scroll.words} words drawn at once), slowest frame ${scroll.worst} ms`);
    const tPlay = Date.now();
    await page.locator('.ve-play').click();
    await page.waitForFunction(() => { const v = document.querySelector('.ve-frame video'); return !v.paused && v.currentTime > 0.5; }, null, { timeout: 30000 });
    timings.longPlayStartMs = Date.now() - tPlay;
    await page.locator('.ve-play').click();
    // Jump far in and play there.
    const tSeek = Date.now();
    const r = await page.locator('.ve-ruler').boundingBox();
    await page.mouse.click(r.x + r.width * 0.7, r.y + 10);
    await page.waitForFunction(() => { const v = document.querySelector('.ve-frame video'); return v && !v.seeking && v.readyState >= 2 && v.currentTime > 60; }, null, { timeout: 30000 });
    timings.longSeekMs = Date.now() - tSeek;
    // Cut words near the start.
    const live = page.locator('.ve-script .ve-w[data-i]:not(.is-cut):not(.ve-w--f)');
    const tCut = Date.now();
    await live.nth(20).click();
    await live.nth(26).click({ modifiers: ['Shift'] });
    await page.keyboard.press('Delete');
    await page.locator('.ve-toast.is-on').waitFor({ timeout: 10000 });
    timings.longCutMs = Date.now() - tCut;
    await savedOn();
    doc = await until(id, d => d.cuts.some(c => c.by === 'you'), 'the cut by hand');
    check(timings.longCutMs < 3000, `a cut by hand took ${timings.longCutMs} ms to show (select, cut, toast), and is on the server`);
    await quiet();
    await shot('h2-long-editor');
    await step('export');
    // The recording is 360p: the file made again is 720p, which is plenty for it and takes less than half the time of 1080p.
    await page.locator('.ve-chip', { hasText: '720p' }).click();
    await savedOn();
    await quiet();
    const again = await (await makeShape(id, '16:9', 'wide')).wait(2400000);
    timings.longExport720Seconds = Math.round(again.seconds);
    const info2 = await probe(mediaFile(again.doc.export.files['16:9'].file));
    check(Math.abs(info2.duration - outOf(again.doc)) < 0.15 && !!info2.audio && Math.abs(info2.audio.duration - outOf(again.doc)) < 0.15, `made again after the cut: ${(info2.duration / 60).toFixed(2)} min, the edit is ${(outOf(again.doc) / 60).toFixed(2)} min (difference ${(info2.duration - outOf(again.doc)).toFixed(3)}s), ${(info2.size / 1e6).toFixed(0)} MB`);
    const loud = await loudness(mediaFile(again.doc.export.files['16:9'].file));
    check(Math.abs(loud.lufs + 16) <= 1.5, `loudness ${loud.lufs} LUFS`);
    await shot('h3-long-export');
    note(`timings: ${JSON.stringify(timings)}`);
  }

  check(problems.length === 0, `no console errors${problems.length ? ': ' + problems.join(' | ') : ''}`);
} catch (err) {
  failed = true;
  console.error(`\n  FAILED: ${err.stack}`);
  await shot('failed').catch(() => {});
} finally {
  keepState();
  await browser.close().catch(() => {});
  await vite.close().catch(() => {});
  if (!keep) {
    for (const id of new Set([...made, ...(state.all ?? [])])) await remove(id).catch(() => {});
    rmSync(work, { recursive: true, force: true });
    rmSync(stateFile, { force: true });
  }
  if (serverProcess) { serverProcess.kill(); await sleep(300); }
  if (ownServer && !keep) rmSync(mediaDir, { recursive: true, force: true });
}
console.log(failed ? '\nSome checks failed.' : `\nAll ${checks} checks passed.`);
if (Object.keys(timings).length) console.log(`Timings: ${JSON.stringify(timings)}`);
process.exit(failed ? 1 : 0);
