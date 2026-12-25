// A pass against the REAL server on 127.0.0.1:4890 (or API_URL), which also serves the built web app (run npm run build first).
// Makes its own sample video through the API, edits it, exports it, and removes it again.
// WebKit is used because it plays the H.264 light copy; Playwright's Chromium build does not.
// Run with `npm run test:live -w web`.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright';

const shots = join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(shots, { recursive: true });
const api = process.env.API_URL || 'http://127.0.0.1:4890', web = process.env.WEB_URL || api; // the server serves the built app; set WEB_URL=http://127.0.0.1:4891 to test the dev server

function check(ok, what) {
  if (!ok) throw new Error(`Check failed: ${what}`);
  console.log(`    ok  ${what}`);
}

const created = await (await fetch(`${api}/api/projects/sample`, { method: 'POST' })).json();
const id = created.project.id;
console.log(`live: sample project ${id}`);
const read = async () => (await fetch(`${api}/api/projects/${id}`)).json();
const browser = await webkit.launch();
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', e => problems.push(String(e)));
  const shot = file => page.screenshot({ path: join(shots, `live-${file}.png`) });

  await page.goto(web);
  await page.locator('.ve-vid').first().waitFor();
  await page.waitForTimeout(600);
  await shot('01-home-importing');
  await page.goto(`${web}/#/p/${id}/cut`);
  await page.locator('.ve-script .ve-w').first().waitFor({ timeout: 300000 });
  check(true, 'the import finishes and the editor opens by itself with the real transcript');
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  await shot('02-cut');
  const first = await read();
  console.log(`    words ${first.transcript.words.length}, fillers ${first.transcript.words.filter(w => w.kind === 'filler').length}, silences ${first.transcript.silences.length}, take groups ${first.takeGroups.length}, caption lines ${first.captions.lines.length}, cuts ${first.cuts.length}`);

  await page.locator('.ve-play').click();
  await page.waitForFunction(() => document.querySelector('video').currentTime > 1, null, { timeout: 10000 });
  await page.locator('.ve-play').click();
  check(true, 'the real light copy plays');

  for (const name of ['Remove fillers', 'Remove silences', 'Remove retakes']) {
    const button = page.getByRole('button', { name });
    if (await button.count()) await button.click();
  }
  await page.locator('.ve-script .ve-w[data-i]:not(.is-cut)').nth(1).click();
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => document.querySelector('.ve-save')?.textContent === 'Saved', null, { timeout: 10000 });
  const edited = await read();
  check(edited.cuts.length > first.cuts.length, `the server holds the edits after autosave (${edited.cuts.length} cuts)`);
  await page.waitForTimeout(400);
  await shot('03-cut-edited');

  await page.locator('.ve-step[data-step="captions"]').click();
  await page.getByRole('button', { name: 'Bold pop' }).click();
  await page.waitForTimeout(400);
  await shot('04-captions');

  await page.locator('.ve-step[data-step="export"]').click();
  await page.getByRole('button', { name: /^Make the (wide|tall|square) video/ }).click();
  await page.getByRole('link', { name: /^Download the/ }).waitFor({ timeout: 180000 });
  const exported = await read();
  check(!!exported.export.file, `the export finished: ${exported.export.file}`);
  check(exported.cuts.length === edited.cuts.length && exported.captions.style === 'bold-pop', 'the export did not disturb the edits');
  await page.getByRole('button', { name: 'Play it' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2, null, { timeout: 20000 });
  const length = await page.evaluate(() => document.querySelector('.ve-exp-video').duration);
  console.log(`    finished file is ${length.toFixed(1)}s long`);
  await shot('05-export-ready');

  await page.waitForFunction(() => document.querySelector('.ve-save')?.textContent === 'Saved', null, { timeout: 10000 });
  await page.reload();
  await page.getByRole('link', { name: /^Download the/ }).waitFor({ timeout: 20000 });
  check((await read()).export.file === exported.export.file, 'after a reload the finished file and the edits are still there');
  check(problems.length === 0, `no console errors${problems.length ? ': ' + problems.join(' | ') : ''}`);
} catch (err) {
  failed = true;
  console.error(`  FAILED: ${err.stack}`);
} finally {
  await browser.close();
  await fetch(`${api}/api/projects/${id}`, { method: 'DELETE' });
  console.log('live: sample project removed');
}
process.exit(failed ? 1 : 0);
