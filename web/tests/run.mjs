// Playwright checks for the web app, in mock mode, in Chromium and WebKit at 1440x900.
// Run with `npm test -w web`. Screenshots land in web/tests/shots/ (not in git).
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';
import { publish } from './publish.mjs';
import { sound } from './sound.mjs';
import { workflows } from './workflows.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, 'shots');
mkdirSync(shots, { recursive: true });

const only = process.argv[2];
const engines = [['chromium', chromium], ['webkit', webkit]].filter(([name]) => !only || name === only);

const server = await createServer({ root: join(here, '..'), logLevel: 'error', server: { port: 4899, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}/?mock=1`;
/** The shared rules, loaded as the app loads them, so the checks compare the screen with the same formulas. */
const shared = await server.ssrLoadModule('@bmv/shared');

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

  // ---- Colour ----
  await step(page, 'colour');
  await page.waitForFunction(() => window.__bmvLook && document.querySelector('.ve-lookc[data-on]'));
  check(await page.evaluate(() => window.__bmvLook.mode) === 'webgl', 'the look is drawn on a WebGL canvas over the video');
  check((await page.locator('.ve-bh .ve-h').textContent()) === 'Corrected, then Warm studio', 'the sample opens corrected, with Warm studio');
  check((await page.locator('.ve-step[data-step="colour"] i').textContent()) === 'Warm studio' && await page.locator('.ve-step[data-step="colour"]').getAttribute('data-state') === 'done', 'the step rail says "Warm studio", done');
  await page.waitForFunction(() => {
    const list = JSON.parse(localStorage.getItem('bmv:mock:projects') ?? '[]');
    const unsaved = Object.keys(localStorage).filter(k => k.startsWith('bmv:unsaved:')).map(k => JSON.parse(localStorage.getItem(k)));
    return !!(unsaved[0] ?? list[0])?.look.correction;
  }, null, { timeout: 15000 });
  const fix = (await doc(page)).look.correction;
  const L = shared.CORRECTION_LIMITS;
  check(fix.black >= L.black[0] && fix.black <= L.black[1] && fix.white >= L.white[0] && fix.white <= L.white[1] && fix.gamma >= L.gamma[0] && fix.gamma <= L.gamma[1]
    && [fix.rGain, fix.gGain, fix.bGain].every(g => g >= L.gain[0] && g <= L.gain[1]), `"Correct the footage" measured this video and kept safe numbers in the document (${JSON.stringify(fix)})`);
  check(!/black|gamma|gain|white point|histogram/i.test(await page.locator('.ve-bench').innerText()), 'nothing technical is shown about the correction');
  await page.waitForTimeout(700);
  await shot('13a-colour');

  const SPOT = [0.93, 0.62];
  const drawnAt = (x = SPOT[0], y = SPOT[1]) => page.evaluate(([px, py]) => window.__bmvLook.read(px, py), [x, y]);
  /** The same place on the untouched video frame. */
  const rawAt = (x = SPOT[0], y = SPOT[1]) => page.evaluate(([px, py]) => {
    const v = document.querySelector('video');
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0);
    return [...ctx.getImageData(Math.floor(px * c.width), Math.floor(py * c.height), 1, 1).data].slice(0, 3);
  }, [x, y]);
  const close = (a, b, by) => a.every((v, i) => Math.abs(v - b[i]) <= by);
  const formula = (raw, d, looks) => shared.gradePixel(raw.map(v => v / 255), shared.resolveLook(d.look, looks)).map(v => Math.round(v * 255));
  const library = () => page.evaluate(() => JSON.parse(localStorage.getItem('bmv:mock:library') ?? '{"looks":[]}'));
  const warmthOf = c => c[0] - c[2];

  let raw = await rawAt();
  let drawn = await drawnAt();
  check(close(drawn, formula(raw, await doc(page), []), 3), `the canvas shows what the shared formula says (video ${raw}, drawn ${drawn}, formula ${formula(raw, await doc(page), [])})`);
  check(close(await drawnAt(0.1, 0.62), await rawAt(0.1, 0.62), 3), 'left of the before-and-after line the video is untouched');
  const warm = warmthOf(drawn);

  // Looks: cooler and warmer, measured on the canvas.
  await page.locator('.ve-look', { hasText: 'Cool boardroom' }).click();
  check((await doc(page)).look.lookId === 'cool-boardroom', 'clicking a look keeps it in the document');
  const cool = warmthOf(await drawnAt());
  await shot('13b-colour-cool');
  await page.locator('.ve-look', { hasText: 'Cool boardroom' }).click();
  check((await doc(page)).look.lookId === 'none' && (await page.locator('.ve-bh .ve-h').textContent()) === 'Corrected, no look yet', 'clicking the chosen look again takes it off');
  const plain = warmthOf(await drawnAt());
  await page.locator('.ve-look', { hasText: 'Warm studio' }).click();
  check(warm > plain + 8 && plain > cool + 8, `Warm studio is redder and less blue than no look, Cool boardroom the other way (red minus blue: warm ${warm}, none ${plain}, cool ${cool})`);
  check(await page.locator('.ve-step[data-step="colour"]').getAttribute('data-state') === 'you', 'the step rail marks Colour as changed by you');

  // The small pictures on the cards are this video's frame through each look.
  const cards = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ve-look')].map(b => {
    const c = b.querySelector('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let r = 0, bl = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; bl += d[i + 2]; }
    return [b.dataset.look, (r - bl) / (d.length / 4)];
  })));
  check(Object.keys(cards).length === 5 && cards['warm-studio'] > cards['clean-daylight'] + 4 && cards['clean-daylight'] > cards['cool-boardroom'] + 4, 'each look card shows this video’s frame with that look (four built in, one saved by the team)');

  // Before and after: drag the line, move it with the keys, switch it off.
  const frameBox = await page.locator('.ve-frame').boundingBox();
  check(close(await drawnAt(0.5, 0.62), formula(await rawAt(0.5, 0.62), await doc(page), []), 3), 'right of the line the look is on');
  const handle = await page.locator('.ve-split').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(frameBox.x + frameBox.width * 0.5, handle.y + handle.height / 2, { steps: 4 });
  await page.mouse.move(frameBox.x + frameBox.width * 0.7, handle.y + handle.height / 2, { steps: 4 });
  await page.mouse.up();
  check(await page.locator('.ve-split').getAttribute('aria-valuenow') === '70', 'the before-and-after line follows the pointer');
  check(close(await drawnAt(0.5, 0.62), await rawAt(0.5, 0.62), 3), 'the part the line passed over is now "before"');
  await shot('13c-colour-compare');
  await page.locator('.ve-split').focus();
  await page.keyboard.press('ArrowLeft');
  check(await page.locator('.ve-split').getAttribute('aria-valuenow') === '65', 'arrow keys move the line');
  check(await page.locator('.ve-frame .ve-cap').count() === 0 && await page.locator('.ve-frame .ve-g').count() === 0, 'captions and graphics step aside while comparing');
  await page.getByRole('switch', { name: 'Before and after' }).click();
  check(await page.locator('.ve-split').count() === 0 && await page.locator('.ve-frame .ve-g').count() === 3, 'switching "Before and after" off takes the line away and brings the graphics back');
  check(close(await drawnAt(0.1, 0.62), formula(await rawAt(0.1, 0.62), await doc(page), []), 3), 'with the line off the whole frame has the look');

  // Fine-tune: one drag of a slider is one step of history.
  const untuned = warmthOf(await drawnAt());
  await page.getByLabel('Warmth').focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  check(Math.abs((await doc(page)).look.warmth - 0.2) < 0.001 && warmthOf(await drawnAt()) > untuned + 5, 'the Warmth slider warms the picture');
  await page.getByLabel('Strength').focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft');
  check(Math.abs((await doc(page)).look.strength - 0.9) < 0.001, 'the Strength slider turns the look down');
  await page.locator('.ve-bh').click();
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  let lookNow = (await doc(page)).look;
  check(lookNow.warmth === 0 && lookNow.strength === 1 && lookNow.lookId === 'warm-studio', 'one Undo per slider puts each back');
  await page.keyboard.press(`${mod}+Shift+z`);
  await page.getByRole('switch', { name: 'Correct the footage' }).click();
  lookNow = (await doc(page)).look;
  check(lookNow.correct === false && close(await drawnAt(), formula(await rawAt(), await doc(page), []), 3) && (await page.locator('.ve-bh .ve-h').textContent()) === 'Warm studio', 'the correction switches off, on the video and in the title');
  await page.getByRole('switch', { name: 'Correct the footage' }).click();

  // Save as look, rename it, remove it.
  await page.getByRole('button', { name: 'Save as look' }).click();
  check((await page.locator('.ve-toast.is-on').textContent()).includes('Give the look a name first'), 'a look needs a name before it is saved');
  await page.getByLabel('Name this look').fill('Evening warm');
  await page.getByRole('button', { name: 'Save as look' }).click();
  let lib = await library();
  const mine = lib.looks.find(l => l.name === 'Evening warm');
  lookNow = (await doc(page)).look;
  check(mine && Math.abs(mine.warmth - 0.45) < 0.001 && mine.by === 'you' && lookNow.lookId === mine.id && lookNow.warmth === 0, '"Save as look" keeps the look in the library, with the fine-tune folded in, and chooses it');
  check(await page.locator('.ve-look', { hasText: 'Evening warm' }).getAttribute('aria-pressed') === 'true' && (await page.locator('.ve-look', { hasText: 'Evening warm' }).innerText()).includes('By you'), 'the saved look joins the row, marked "By you"');
  check((await page.locator('.ve-step[data-step="colour"] i').textContent()) === 'Evening warm', 'the step rail names the saved look');
  check(close(await drawnAt(), formula(await rawAt(), await doc(page), lib.looks), 3), 'the saved look is drawn by the same formula');
  await page.waitForTimeout(400);
  await shot('13d-colour-saved-look');
  await page.getByLabel('Look name').fill('Evening');
  await page.getByLabel('Look name').press('Enter');
  check((await library()).looks.some(l => l.id === mine.id && l.name === 'Evening') && await page.locator('.ve-look', { hasText: /^Evening/ }).count() === 1, 'a saved look can be renamed');
  await page.locator('.ve-toast button', { hasText: 'Undo' }).click();
  check((await library()).looks.some(l => l.name === 'Evening warm'), 'renaming can be undone');
  await page.getByRole('button', { name: 'Remove look' }).click();
  check(!(await library()).looks.some(l => l.id === mine.id) && await page.locator('.ve-look').count() === 5 && (await page.locator('.ve-bh .ve-h').textContent()) === 'Corrected, no look yet', 'a saved look can be removed');
  await page.locator('.ve-toast button', { hasText: 'Undo' }).click();
  check((await library()).looks.some(l => l.id === mine.id) && await page.locator('.ve-look').count() === 6, 'removing a look can be undone');

  // Smooth while it plays: one draw for each new frame of the video.
  await page.getByRole('switch', { name: 'Before and after' }).click();
  const rate = await page.evaluate(async () => {
    const v = document.querySelector('video');
    let shown = 0, live = true;
    const count = () => { shown += 1; if (live) v.requestVideoFrameCallback(count); };
    document.querySelector('.ve-play').click();
    await new Promise(r => setTimeout(r, 400));
    v.requestVideoFrameCallback(count);
    const t0 = v.currentTime, n0 = window.__bmvLook.drawn();
    await new Promise(r => setTimeout(r, 2000));
    live = false;
    const out = { seconds: v.currentTime - t0, shown, draws: window.__bmvLook.drawn() - n0, ms: window.__bmvLook.lastDrawMs(), relayed: window.__bmvLook.relayed() };
    document.querySelector('.ve-play').click();
    return out;
  });
  // The playhead jumps over cuts while it plays, so the count is against the frames the browser really showed.
  check(rate.shown >= 8 && rate.draws >= rate.shown - 1, `while playing, the look is drawn once for every video frame the browser shows (${rate.draws} draws for ${rate.shown} frames in ${rate.seconds.toFixed(2)}s of video, ${rate.ms.toFixed(1)} ms a draw${rate.relayed ? ', through the 2D relay' : ''})`);
  await page.getByRole('switch', { name: 'Before and after' }).click();

  if (name === 'chromium') {
    // A browser without WebGL: CSS filters on the video, and the plain frame over its left part for "Before".
    await saved(page);
    await page.evaluate(() => localStorage.setItem('bmv:nogl', '1'));
    await page.reload();
    await page.waitForFunction(() => window.__bmvLook?.mode === 'css' && document.querySelector('video')?.readyState >= 2);
    check(await page.evaluate(() => /saturate|contrast|sepia/.test(document.querySelector('video').style.filter)) && await page.locator('.ve-lookc[data-on]').count() === 1 && await page.locator('.ve-split').count() === 1, 'without WebGL the look falls back to CSS filters, and before-and-after still works');
    await page.waitForTimeout(700);
    await shot('13e-colour-no-webgl');
    await page.evaluate(() => localStorage.removeItem('bmv:nogl'));
    await page.reload();
    await page.waitForFunction(() => window.__bmvLook?.mode === 'webgl' && document.querySelector('.ve-lookc[data-on]'));
  }

  // ---- Graphics ----
  await step(page, 'graphics');
  check((await page.locator('.ve-bh .ve-h').textContent()) === '3 graphics added' && (await page.locator('.ve-step[data-step="graphics"] i').textContent()) === '3 added', 'the sample opens with the brand intro, name title and logo');
  const graphic = async kind => (await doc(page)).graphics.find(g => g.kind === kind);
  const onVideo = kind => page.locator(`.ve-frame .ve-g--${kind}[data-on="true"]`).count();
  const seekSource = async t => {
    const d = await doc(page);
    const r = await page.locator('.ve-ruler').boundingBox();
    const w = await page.locator('.ve-tlin').evaluate(el => el.getBoundingClientRect().width);
    await page.mouse.click(r.x + (t / d.media.duration) * w, r.y + 10);
    await page.waitForFunction(at => Math.abs(document.querySelector('video').currentTime - at) < 0.2 && !document.querySelector('video').seeking, t);
  };
  const outNow = async () => { const d = await doc(page); return shared.sourceToOut(await page.evaluate(() => document.querySelector('video').currentTime), d.cuts, d.media.duration); };

  await page.getByRole('switch', { name: 'Name title' }).click();
  check(!(await graphic('title')) && (await page.locator('.ve-bh .ve-h').textContent()) === '2 graphics added' && await page.locator('.ve-gclip[data-kind="title"]').count() === 0, 'switching the name title off takes it out of the document and off the track');
  await page.getByRole('switch', { name: 'Name title' }).click();
  let title = await graphic('title');
  check(title.startOut === 4 && title.endOut === 9 && title.text === 'Emma Clarke' && title.sub === 'CEO', 'switched on again it has its defaults: 4 to 9 seconds, the speaker’s name and role');
  let tOut = await outNow();
  check(tOut >= 4 && tOut < 9 && await onVideo('title') === 1, `the playhead goes to the name title and it is on the video (${tOut.toFixed(2)}s of the finished cut)`);
  check((await page.locator('.ve-g--title').innerText()).replace(/\s+/g, ' ') === 'Emma Clarke CEO', 'the name title shows the name, and the role under it');
  const titleSize = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ve-g--title')).fontSize) / document.querySelector('.ve-frame').clientWidth);
  check(Math.abs(titleSize - 0.029) < 0.002, 'graphics are sized from the video frame, so they scale with the preview');
  await page.waitForTimeout(400);
  await shot('13f-graphics');

  // The right time, on the finished cut.
  const moments = { on: 0, off: 0 };
  for (const t of [1.2, 3.4, 9, 14, 22]) {
    await seekSource(t);
    await page.waitForTimeout(80);
    const d = await doc(page);
    tOut = await outNow();
    const expected = shared.graphicOn(d.graphics.find(g => g.kind === 'title'), tOut, shared.projectDurations(d).out);
    if ((await onVideo('title') === 1) !== expected) throw new Error(`Check failed: at ${tOut.toFixed(2)}s of the finished cut the name title should be ${expected ? 'on' : 'off'}`);
    moments[expected ? 'on' : 'off'] += 1;
  }
  check(moments.on >= 1 && moments.off >= 2, `the name title is on the video only between 4 and 9 seconds of the finished cut (${moments.on} moments on, ${moments.off} off)`);
  await seekSource(1.2);
  check(await onVideo('intro') === 1 && (await page.locator('.ve-g--intro b').textContent()) === 'Why nobody replies to your posts', 'the brand intro covers the first 3 seconds, with the video’s title');
  await page.waitForTimeout(450);
  await shot('13g-graphics-intro');
  await seekSource(22);
  check(await onVideo('intro') === 0 && await onVideo('logo') === 1, 'after the intro only the logo stays on');

  // Words, corner, your own logo.
  await page.getByLabel('Name title text').fill('Priya Shah, Founder');
  title = await graphic('title');
  check(title.text === 'Priya Shah' && title.sub === 'Founder' && (await page.locator('.ve-gclip[data-kind="title"] span').textContent()) === 'Priya Shah, Founder', 'typing changes the name and the role, on the track too');
  await page.locator('.ve-bh').click();
  await page.keyboard.press(`${mod}+z`);
  await page.waitForFunction(() => document.querySelector('[aria-label="Name title text"]').value === 'Emma Clarke, CEO', null, { timeout: 3000 }).catch(() => {});
  check((await graphic('title')).text === 'Emma Clarke' && await page.getByLabel('Name title text').inputValue() === 'Emma Clarke, CEO', `one Undo puts the whole name back (${(await graphic('title')).text}, ${await page.getByLabel('Name title text').inputValue()})`);
  await page.getByLabel('Intro title').fill('One post, one buyer');
  check((await graphic('intro')).text === 'One post, one buyer', 'the intro’s title can be changed');
  await page.getByRole('button', { name: 'Bottom left' }).click();
  check((await graphic('logo')).position === 'bottom-left' && await page.locator('.ve-g--logo[data-pos="2"]').count() === 1, 'the logo moves to the corner that was picked');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFklEQVR4nGP8z8Dwn4EIwESMolGFFAEAzxgCDvPxLzQAAAAASUVORK5CYII=', 'base64');
  await page.getByLabel('Your logo file').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => document.querySelector('.ve-g--logo img')?.src.startsWith('data:image/png'));
  check(((await library()).brand?.logo ?? '').startsWith('data:image/png'), '"Use your logo" keeps the picture in the library and puts it on the video');
  await page.waitForTimeout(350);
  await shot('13h-graphics-own-logo');
  await page.getByRole('button', { name: 'Use the flower' }).click();
  check(!(await library()).brand?.logo && await page.locator('.ve-g--logo img[src="/kit/flower.svg"]').count() === 1, '"Use the flower" goes back to the built-in logo');

  // The track: move, resize, snap, Undo.
  const clip = page.locator('.ve-gclip[data-kind="title"]');
  const dragClip = async (fromX, dx, pause) => {
    const box = await clip.boundingBox();
    const x = box.x + fromX(box), y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y, { steps: 4 });
    await page.mouse.move(x + dx, y, { steps: 4 });
    if (pause) await pause();
    await page.mouse.up();
  };
  const t0 = await graphic('title');
  await dragClip(b => b.width / 2, 120, () => shot('13i-graphics-dragging'));
  let t1 = await graphic('title');
  check(t1.startOut > t0.startOut + 2 && Math.abs((t1.endOut - t1.startOut) - 5) < 0.01, `dragging the name title on the track moves it and keeps its length (${t0.startOut}s to ${t1.startOut}s)`);
  check((await page.locator('.ve-toast.is-on').textContent()).startsWith('Name title now'), 'a toast says where it is now, with Undo');
  check((await page.locator('.ve-opt[data-kind="title"] small').textContent()) === `${shared.clock(t1.startOut)} to ${shared.clock(t1.endOut)}`, 'the bench shows the new time');
  await page.keyboard.press(`${mod}+z`);
  check((await graphic('title')).startOut === t0.startOut, 'Undo puts it back');
  await dragClip(b => b.width - 2, 60);
  t1 = await graphic('title');
  check(t1.startOut === t0.startOut && t1.endOut > t0.endOut + 1, 'dragging its end makes it longer');
  await dragClip(b => 2, 40);
  const t2 = await graphic('title');
  check(t2.startOut > t1.startOut + 0.5 && t2.endOut === t1.endOut, 'dragging its start trims the start');
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  check((await graphic('title')).endOut === t0.endOut, 'each drag is one Undo');
  // Snap: dropped near the playhead, the start lands on it.
  await seekSource(16);
  const head = await outNow();
  const cb = await clip.boundingBox();
  const headX = await page.locator('.ve-ph').evaluate(el => el.getBoundingClientRect().left + 7.5);
  await dragClip(() => 30, headX - cb.x + 5);
  check(Math.abs((await graphic('title')).startOut - head) < 0.02, 'with Snap on, a graphic dropped near the playhead lands on it');
  await page.keyboard.press(`${mod}+z`);
  await clip.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  check(Math.abs((await graphic('title')).startOut - (t0.startOut + 1)) < 0.001, 'arrow keys nudge the chosen graphic half a second');
  await page.keyboard.press(`${mod}+z`);

  // Choose a graphic from the track on another step, and on the video.
  await step(page, 'cut');
  await page.locator('.ve-gclip[data-kind="logo"]').click({ position: { x: 300, y: 8 } });
  await page.locator('.ve-step.is-sel[data-step="graphics"]').waitFor();
  check(await page.locator('.ve-opt[data-kind="logo"].is-sel').count() === 1 && await page.locator('.ve-gclip[data-kind="logo"].is-sel').count() === 1, 'clicking a graphic on the track opens the Graphics step with it chosen');
  await page.getByRole('button', { name: 'Show' }).click();
  check(await onVideo('intro') === 1 && await page.locator('.ve-opt[data-kind="intro"].is-sel').count() === 1, '"Show" moves the playhead onto the intro');
  await clip.click();
  await page.locator('.ve-frame .ve-g--logo').click();
  check(await page.locator('.ve-opt[data-kind="logo"].is-sel').count() === 1 && await page.locator('.ve-frame .ve-g--logo.is-sel').count() === 1, 'clicking a graphic on the video chooses it');
  check(await page.locator('.ve-step[data-step="graphics"]').getAttribute('data-state') === 'you', 'the step rail marks Graphics as changed by you');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ve-g--title')).transitionDuration) < 0.001), 'with reduced motion the graphics do not ease in');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  check(await page.evaluate(() => getComputedStyle(document.querySelector('.ve-g--title')).transitionDuration.startsWith('0.3s')), 'otherwise they ease in and out in 300 ms');
  check(await noPageScroll(page), 'Colour and Graphics fit 1440x900 with no page scroll');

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
  for (const [i, key] of ['schedule', 'repurpose'].entries()) {
    await step(page, key);
    check(await page.locator('.ve-bh .ve-h').count() === 1 && await page.locator(`.ve-b[data-b=${key}]`).count() === 1, `${key} opens its own bench`);
    await page.waitForTimeout(300);
    await shot(`14-${i + 1}-${key}`);
  }
  await step(page, 'export');
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await shot('15-export');
  await page.getByRole('button', { name: 'Make the wide video' }).click();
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
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await page.locator('.ve-b[data-approval=sent]').waitFor();
  check((await doc(page)).approval.state === 'sent', '"Send for approval" is kept with the video');
  await shot('19-approved');

  // ---- Saving and reload ----
  await saved(page);
  const beforeReload = await doc(page);
  await page.reload();
  await page.locator('.ve-when').waitFor();
  const afterReload = await doc(page);
  check(afterReload.cuts.length === beforeReload.cuts.length && afterReload.captions.style === 'bold-pop' && afterReload.captions.lines[0].edited && afterReload.splits.length === 1 && afterReload.approval.state === 'sent', 'after a reload every edit is still there');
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
  await step(page, 'colour');
  await page.waitForTimeout(400);
  check(await noPageScroll(page) && await page.evaluate(() => { const b = document.querySelector('.ve-bb'); return b.scrollWidth <= b.clientWidth; }), 'Colour fits 1280x800');
  await shot('20a-colour-1280');
  await step(page, 'graphics');
  await page.waitForTimeout(400);
  check(await noPageScroll(page) && await page.evaluate(() => [...document.querySelectorAll('.ve-opt--g')].every(r => r.scrollWidth <= r.clientWidth)), 'Graphics fits 1280x800, nothing pushed out of its row');
  await shot('20b-graphics-1280');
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

// `PART=first` runs the checks above, `PART=sound` the voice, music and sound effects checks, `PART=workflows` the builder's, `PART=publish` export shapes, approval, schedule, repurpose, Home's live cards and the shortcuts sheet. Without it, all run.
const part = process.env.PART;
let failed = false;
for (const [name, engine] of engines) {
  try {
    if (!part || part === 'first') await run(name, engine);
    if (!part || part === 'sound') await sound(name, engine, { base, shots, check, shared });
    if (!part || part === 'workflows') await workflows(name, engine, { base, shots, check, shared });
    if (!part || part === 'publish') await publish(name, engine, { base, shots, check, shared });
  } catch (err) { failed = true; console.error(`  FAILED in ${name}: ${err.stack}`); }
}
await server.close();
console.log(failed ? '\nSome checks failed.' : `\nAll checks passed in ${engines.map(e => e[0]).join(' and ')}.`);
process.exit(failed ? 1 : 0);
