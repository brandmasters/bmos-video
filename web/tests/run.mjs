// Playwright checks for the web app, in mock mode, in Chromium and WebKit at 1440x900.
// Run with `npm test -w web`. Screenshots land in web/tests/shots/ (not in git).
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, 'shots');
mkdirSync(shots, { recursive: true });

const only = process.argv[2];
const engines = [['chromium', chromium], ['webkit', webkit]].filter(([name]) => !only || name === only);

const server = await createServer({ root: join(here, '..'), logLevel: 'error', server: { port: 4899, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}/?mock=1`;

function check(ok, what) {
  if (!ok) throw new Error(`Check failed: ${what}`);
  console.log(`    ok  ${what}`);
}

/** The open document as the app last kept it: the unsaved copy if there is one, else the mock server's copy. */
const doc = page => page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('bmv:mock:projects') ?? '[]');
  const unsaved = Object.keys(localStorage).filter(k => k.startsWith('bmv:unsaved:')).map(k => JSON.parse(localStorage.getItem(k)));
  return unsaved[0] ?? list[0];
});

function removedSeconds(d) {
  const ranges = d.cuts.map(c => [c.start, c.end]).sort((a, b) => a[0] - b[0]);
  let total = 0, end = -1;
  for (const [a, b] of ranges) { if (b > end) { total += b - Math.max(a, end); end = b; } }
  return total;
}

const saved = page => page.waitForFunction(() => document.querySelector('.ve-save')?.textContent === 'Saved', null, { timeout: 8000 });
const word = (page, text, nth = 0) => page.locator('.ve-script .ve-w[data-i]', { hasText: new RegExp(`^${text}$`) }).nth(nth);
const step = async (page, name) => {
  await page.locator(`.ve-step[data-step="${name}"]`).click();
  await page.locator(`.ve-step.is-sel[data-step="${name}"]`).waitFor();
};
const noPageScroll = page => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);

async function run(name, engine) {
  console.log(`\n${name}`);
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', e => problems.push(String(e)));
  const shot = file => page.screenshot({ path: join(shots, `${name}-${file}.png`) });
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

  // ---- Home ----
  await page.goto(base);
  await page.getByRole('button', { name: 'Try the sample video' }).waitFor();
  await shot('01-home-empty');
  await page.getByRole('button', { name: 'Try the sample video' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-vid .ve-pill')?.textContent === 'Needs you', null, { timeout: 90000 });
  check(true, 'the sample video is made and shows "Needs you"');
  await shot('02-home');

  // A dropped file shows its name and the button changes.
  await page.locator('input[type=file]').setInputFiles({ name: 'my-talk.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a real video') });
  await page.getByRole('button', { name: 'Edit it with LinkedIn talking head' }).waitFor();
  await page.getByRole('radio', { name: /Reels 9:16/ }).click();
  await shot('03-home-file-picked');
  await page.getByRole('button', { name: 'Edit it with Reels 9:16' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ve-vid').length === 2);
  await page.waitForFunction(() => [...document.querySelectorAll('.ve-vid .ve-pill')].every(p => p.textContent === 'Needs you'), null, { timeout: 30000 });
  check((await doc(page)).workflowId === 'wf-reels', 'an uploaded video keeps the workflow that was picked');

  // Remove with Undo, then remove for good.
  await page.locator('.ve-vid-x').first().click({ force: true });
  await page.waitForFunction(() => document.querySelectorAll('.ve-vid').length === 1);
  await page.locator('.ve-toast button', { hasText: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ve-vid').length === 2);
  check(true, 'removing a video can be undone');
  await page.locator('.ve-vid-x').first().click({ force: true });
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('bmv:mock:projects')).length === 1);
  check(true, 'without Undo the video is deleted once the toast has gone');

  // ---- Editor: open, play ----
  await page.locator('.ve-vid').first().click();
  await page.locator('.ve-script .ve-w').first().waitFor();
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  check(/#\/p\/.+\/cut$/.test(page.url()), 'the editor opens on the Cut step with its own address');
  check(await noPageScroll(page), 'the editor fits 1440x900 with no page scroll');
  await page.waitForTimeout(400);
  await shot('04-cut-untouched');

  await page.locator('.ve-play').click();
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1.2, null, { timeout: 8000 });
  check((await page.locator('.ve-time b').textContent()) !== '0:00', 'pressing Play moves the time counter');
  check(await page.locator('.ve-w[data-now]').count() === 1, 'the word being spoken is marked in the script');
  await page.keyboard.press('Space');
  check(await page.evaluate(() => document.querySelector('video').paused), 'Space pauses');

  // ---- Skips a cut while playing ----
  await page.getByRole('button', { name: 'Remove silences' }).click();
  const silence = (await doc(page)).cuts.find(c => c.reason === 'silence');
  await word(page, 'replies\\.').click();
  await page.evaluate(() => {
    window.__seen = [];
    const v = document.querySelector('video');
    const tick = () => { window.__seen.push(v.currentTime); window.__raf = requestAnimationFrame(tick); };
    tick();
  });
  await page.locator('.ve-play').click();
  await page.waitForFunction(end => document.querySelector('video').currentTime > end + 0.4, silence.end, { timeout: 8000 });
  await page.locator('.ve-play').click();
  const seen = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__seen; });
  const inside = seen.filter(t => t > silence.start + 0.05 && t < silence.end - 0.05);
  check(inside.length === 0, `playback jumped over the cut (${silence.start.toFixed(2)}s to ${silence.end.toFixed(2)}s), no frame shown from inside it`);
  await page.keyboard.press(`${mod}+z`);
  check((await doc(page)).cuts.length === 0, 'Cmd+Z puts the silences back');

  // ---- Cut two words, Undo ----
  const before = removedSeconds(await doc(page));
  await word(page, 'most').click();
  await word(page, 'founders').click({ modifiers: ['Shift'] });
  check((await page.locator('.ve-spk em').textContent()) === '2 selected', 'click then shift-click selects two words');
  await shot('05-cut-selection');
  await page.keyboard.press('Delete');
  const afterCut = await doc(page);
  check(removedSeconds(afterCut) > before + 0.5, 'Delete cuts the two words and the video gets shorter');
  check(await word(page, 'most').evaluate(el => el.classList.contains('is-cut')), 'cut words are struck through');
  check((await page.locator('.ve-toast.is-on').textContent()).includes('2 words cut'), 'a toast offers Undo');
  await page.locator('.ve-toast button', { hasText: 'Undo' }).click();
  check(removedSeconds(await doc(page)) === before, 'Undo restores the length');
  await page.keyboard.press(`${mod}+Shift+z`);
  check((await doc(page)).cuts.length === 1, 'Shift+Cmd+Z cuts them again');
  // Put back through the script.
  await word(page, 'most').click();
  await page.getByRole('button', { name: 'Put back' }).click();
  check(!(await word(page, 'most').evaluate(el => el.classList.contains('is-cut'))), 'a cut word can be selected and put back');

  // ---- Keyboard: move and select by word ----
  await page.locator('.ve-script').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  check((await page.locator('.ve-spk em').textContent()) === '3 selected', 'arrow keys move by word and Shift+arrows select');
  await page.keyboard.press('Escape');

  // ---- One click: fillers, silences, retakes ----
  await page.getByRole('button', { name: 'Remove fillers' }).click();
  check((await page.locator('.ve-tog').first().textContent()).startsWith('7 fillers'), 'Remove fillers removes all 7, with the real count');
  check(await page.locator('.ve-script .ve-w--f:not(.is-cut)').count() === 0, 'every filler word is struck through');
  await page.getByRole('button', { name: 'Remove silences' }).click();
  await page.getByRole('button', { name: 'Remove retakes' }).click();
  check((await page.locator('.ve-takes-h').textContent()).includes('Take 3 kept, the best one'), 'the best take is kept');
  check(/^\d+ seconds removed$/.test(await page.locator('.ve-h').textContent()), 'the header counts the seconds removed');
  await page.waitForTimeout(300);
  await shot('06-cut-one-click');

  // ---- Switch a take ----
  await page.getByRole('button', { name: 'Show the other 2 takes' }).click();
  await shot('07-cut-takes-open');
  await page.locator('.ve-take', { hasText: 'Take 1' }).getByRole('button', { name: 'Keep this one' }).click();
  check((await doc(page)).takeGroups[0].keptTakeId === 'take1', 'another take can be kept instead');
  check((await page.locator('.ve-takes-h').textContent()).includes('Take 1 kept'), 'the card says which take is kept');
  await page.keyboard.press(`${mod}+z`);
  check((await doc(page)).takeGroups[0].keptTakeId === 'take3', 'Undo brings the best take back');

  // ---- Timeline: split, select a stretch and cut, trim, restore, zoom ----
  await word(page, 'four').click();
  const pieces = await page.locator('.ve-piece').count();
  await page.keyboard.press('s');
  check((await doc(page)).splits?.length === 1 && await page.locator('.ve-piece').count() === pieces + 1, 'S splits the piece under the playhead');
  const last = page.locator('.ve-piece').last();
  await last.dblclick({ position: { x: 20, y: 30 } });
  check(await page.locator('.ve-selr').count() === 1, 'double-click chooses a whole piece');
  const cutsBefore = (await doc(page)).cuts.length;
  await page.locator('.ve-tlbar button', { hasText: 'Cut' }).click();
  check((await doc(page)).cuts.length === cutsBefore + 1, 'the timeline Cut button cuts the chosen stretch');
  await page.keyboard.press(`${mod}+z`);

  // Drag across a piece to choose a stretch of it.
  const lastBox = await page.locator('.ve-piece').last().boundingBox();
  await page.mouse.move(lastBox.x + 20, lastBox.y + 20);
  await page.mouse.down();
  await page.mouse.move(lastBox.x + 60, lastBox.y + 20, { steps: 5 });
  await page.mouse.up();
  const stretchBox = await page.locator('.ve-selr').boundingBox();
  check(stretchBox && stretchBox.width > 25 && stretchBox.width < 60, 'dragging across a piece chooses a stretch of it');
  await page.keyboard.press('Delete');
  check((await doc(page)).cuts.length === cutsBefore + 1, 'Delete cuts the chosen stretch');
  await page.keyboard.press(`${mod}+z`);

  const dragEdge = async (piece, side, dx) => {
    const box = await piece.boundingBox();
    const x = side === 'r' ? box.x + box.width - 3 : box.x + 3, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y, { steps: 4 });
    await page.mouse.move(x + dx, y, { steps: 4 });
    if (dx < -60) await shot('08-timeline-trimming');
    await page.mouse.up();
  };
  await dragEdge(page.locator('.ve-piece').last(), 'r', -70);
  let trims = (await doc(page)).cuts.filter(c => c.reason === 'trim');
  check(trims.length === 1 && trims[0].end - trims[0].start > 1, 'dragging the end of a piece trims it');
  const firstTrim = trims[0];
  await dragEdge(page.locator('.ve-piece').last(), 'r', 30);
  trims = (await doc(page)).cuts.filter(c => c.reason === 'trim');
  check(trims.length === 1 && trims[0].start > firstTrim.start, 'dragging the same edge again adjusts that trim, it does not add a second one');
  await dragEdge(page.locator('.ve-piece').last(), 'l', 24);
  check((await doc(page)).cuts.filter(c => c.reason === 'trim').length === 2, 'dragging the start of a piece trims it too');
  await page.keyboard.press(`${mod}+z`);
  const removedCount = await page.locator('button.ve-clip--x').count();
  await page.locator('button.ve-clip--x').last().click();
  check(await page.locator('button.ve-clip--x').count() === removedCount - 1, 'clicking a removed stretch puts it back');
  await page.keyboard.press(`${mod}+z`);

  await page.getByRole('switch', { name: 'Snap' }).click();
  check(await page.getByRole('switch', { name: 'Snap' }).getAttribute('aria-checked') === 'false', 'Snap switches off');
  await page.getByRole('switch', { name: 'Snap' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  check((await page.locator('.ve-zoom').textContent()) === '4×', 'zoom buttons zoom the timeline');
  check(await page.evaluate(() => { const s = document.querySelector('.ve-tlscroll'); return s.scrollWidth > s.clientWidth * 3; }), 'a zoomed timeline scrolls sideways');
  await shot('09-timeline-zoomed');
  const tl = await page.locator('.ve-tlscroll').boundingBox();
  await page.mouse.move(tl.x + 400, tl.y + 40);
  await page.keyboard.down(mod);
  await page.mouse.wheel(0, 60);
  await page.keyboard.up(mod);
  await page.waitForFunction(() => parseFloat(document.querySelector('.ve-zoom').textContent) < 4);
  check(true, 'Cmd with the wheel zooms the timeline');
  // Scrub on the ruler.
  const ruler = await page.locator('.ve-ruler').boundingBox();
  await page.mouse.click(ruler.x + 300, ruler.y + 10);
  const scrubbed = await page.evaluate(() => document.querySelector('video').currentTime);
  check(scrubbed > 0.5, 'clicking the ruler moves the playhead');
  while (await page.getByRole('button', { name: 'Zoom out' }).isEnabled()) await page.getByRole('button', { name: 'Zoom out' }).click();

  // ---- Captions ----
  await step(page, 'captions');
  await page.locator('.ve-cap').waitFor();
  await shot('10-captions-clean-line');
  await page.getByRole('button', { name: 'Word by word' }).click();
  check(await page.locator('.ve-cap[data-style="1"] u').count() === 1, 'Word by word lights the spoken word');
  await shot('11-captions-word-by-word');
  await page.getByRole('button', { name: 'Bold pop' }).click();
  check((await doc(page)).captions.style === 'bold-pop' && await page.locator('.ve-cap[data-style="2"]').count() === 1, 'the caption style changes on the video');
  await shot('12-captions-bold-pop');
  const size = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ve-cap span')).fontSize) / document.querySelector('.ve-frame').clientWidth);
  check(Math.abs(size - 0.044) < 0.002, 'the caption is sized from the video frame, so it scales with the preview');
  const line = page.locator('.ve-capline input').first();
  await line.fill('Most founders post weekly. Nobody replies.');
  await line.press('Enter');
  const edited = (await doc(page)).captions.lines[0];
  check(edited.edited === true && edited.text.startsWith('Most founders post weekly'), 'a caption line can be typed by hand and is marked as edited');
  await page.getByRole('button', { name: /Hindi/ }).click({ force: true });
  check((await page.locator('.ve-toast.is-on').textContent()).includes('need a speech key'), 'Hindi says it needs a key');
  await shot('13-captions-needs-key');

  // ---- The steps that come next, export, approval ----
  for (const [i, key] of ['voice', 'colour', 'graphics', 'music', 'schedule', 'repurpose'].entries()) {
    await step(page, key);
    check(await page.locator('.ve-bh .ve-h').count() === 1 && await page.locator('.ve-who', { hasText: 'Coming in the next stage' }).count() === 1, `${key} opens a finished "coming" bench`);
    await shot(`14-${i + 1}-${key}`);
  }
  await step(page, 'export');
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await shot('15-export');
  await page.getByRole('button', { name: 'Make the video' }).click();
  await page.locator('.ve-exp-bar').waitFor();
  await shot('16-export-making');
  await page.getByRole('link', { name: 'Download' }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Play it' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2);
  check((await doc(page)).export.file, 'Make the video shows progress, then a file to play and download');
  await shot('17-export-ready');
  await page.getByRole('button', { name: 'Review and approve' }).click();
  await page.locator('.ve-when').waitFor();
  check(/\/approval$/.test(page.url()), '"Review and approve" opens the Approval step');
  await shot('18-approval');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  check((await doc(page)).approval.state === 'approved', 'Approve is kept in the document');
  await shot('19-approved');

  // ---- Saving and reload ----
  await saved(page);
  const beforeReload = await doc(page);
  await page.reload();
  await page.locator('.ve-when').waitFor();
  const afterReload = await doc(page);
  check(afterReload.cuts.length === beforeReload.cuts.length && afterReload.captions.style === 'bold-pop' && afterReload.captions.lines[0].edited && afterReload.splits.length === 1 && afterReload.approval.state === 'approved', 'after a reload every edit is still there');
  await step(page, 'cut');
  await page.locator('.ve-script .ve-w').first().waitFor();
  check(await page.locator('.ve-script .ve-w--f:not(.is-cut)').count() === 0, 'the fillers are still cut on screen after the reload');
  // An edit made a moment before the reload, not yet saved to the server.
  await word(page, 'quiet\\.').click();
  await page.keyboard.press('Delete');
  await page.reload();
  await page.locator('.ve-script .ve-w').first().waitFor();
  check(await word(page, 'quiet\\.').evaluate(el => el.classList.contains('is-cut')), 'an edit made just before a reload is not lost');
  await saved(page);
  check(await page.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('bmv:unsaved:'))), 'once saved, the browser copy is cleared');

  // ---- End of the video ----
  const endDoc = await doc(page);
  const keptEnd = Math.min(endDoc.media.duration, ...endDoc.cuts.filter(c => c.end >= endDoc.media.duration - 0.01).map(c => c.start));
  const rulerBox = await page.locator('.ve-ruler').boundingBox();
  await page.mouse.click(rulerBox.x + ((keptEnd - 1.2) / endDoc.media.duration) * rulerBox.width, rulerBox.y + 10);
  await page.locator('.ve-play').click();
  await page.waitForFunction(() => document.querySelector('.ve-play').getAttribute('aria-label') === 'Play', null, { timeout: 8000 });
  check(Math.abs(await page.evaluate(() => document.querySelector('video').currentTime) - keptEnd) < 0.2, 'playback stops where the kept video ends, not inside the trimmed tail');
  await page.locator('.ve-play').click();
  await page.waitForFunction(() => { const t = document.querySelector('video').currentTime; return t > 0.3 && t < 10; }, null, { timeout: 8000 });
  check(true, 'at the end the video stops, and Play starts it again from the beginning');
  await page.locator('.ve-play').click();

  // ---- Smaller laptop, and the other screens ----
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await noPageScroll(page), 'the editor fits 1280x800 with no page scroll');
  await shot('20-cut-1280');
  await page.locator('.ve-nav button', { hasText: 'Workflows' }).click();
  await page.locator('.ve-t1').waitFor();
  await shot('21-workflows-1280');
  await page.locator('.ve-nav button', { hasText: 'Home' }).click();
  await page.locator('.ve-vid').waitFor();
  await shot('22-home-1280');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.ve-nav button', { hasText: 'Workflows' }).click();
  await shot('23-workflows');

  const banned = /seamless|powerful|unlock|supercharge|revolutionary|magic|prompt|token|\bmodel\b|\bAPI\b|AI-powered|!/i;
  check(!banned.test(await page.locator('.ve-app').innerText()), 'no forbidden words or exclamation marks on screen');
  check(problems.length === 0, `no console errors${problems.length ? ': ' + problems.join(' | ') : ''}`);
  await browser.close();
}

let failed = false;
for (const [name, engine] of engines) {
  try { await run(name, engine); } catch (err) { failed = true; console.error(`  FAILED in ${name}: ${err.stack}`); }
}
await server.close();
console.log(failed ? '\nSome checks failed.' : `\nAll checks passed in ${engines.map(e => e[0]).join(' and ')}.`);
process.exit(failed ? 1 : 0);
