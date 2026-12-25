// Export shapes, approval (editor and the approver's page), schedule, repurpose, Home's live cards, the shortcuts sheet.
// Called from run.mjs. Mock mode: see `__bmvMock` in src/api/mock/mockApi.ts for the three things the checks pretend.
import { join } from 'node:path';

const BANNED = /seamless|powerful|unlock|supercharge|revolutionary|magic|prompt|token|\bmodel\b|\bAPI\b|AI-powered|!/i;

export async function publish(name, engine, { base, shots, check, shared }) {
  console.log(`\n${name}: export, approval, schedule, repurpose, home`);
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  const watch = p => { p.on('console', m => { if (m.type() === 'error') problems.push(m.text()); }); p.on('pageerror', e => problems.push(String(e))); };
  watch(page);
  const shot = (file, p = page) => p.screenshot({ path: join(shots, `${name}-${file}.png`) });
  const toast = () => page.locator('.ve-toast.is-on').textContent();
  const quiet = () => page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  const saved = () => page.waitForFunction(() => document.querySelector('.ve-save')?.textContent === 'Saved', null, { timeout: 8000 });
  /** A project as the app last kept it: the unsaved copy if there is one, else the mock server's. */
  const docOf = id => page.evaluate(id => {
    const unsaved = localStorage.getItem(`bmv:unsaved:${id}`);
    return unsaved ? JSON.parse(unsaved) : JSON.parse(localStorage.getItem('bmv:mock:projects')).find(p => p.id === id);
  }, id);
  const stored = id => page.evaluate(id => JSON.parse(localStorage.getItem('bmv:mock:projects')).find(p => p.id === id), id);
  const step = async key => { await page.locator(`.ve-step[data-step="${key}"]`).click(); await page.locator(`.ve-step.is-sel[data-step="${key}"]`).waitFor(); };
  const rail = key => page.locator(`.ve-step[data-step="${key}"]`);
  const oneInk = async (p = page) => (await p.locator('.ve-btn--ink:visible').count()) === 1;
  const fits = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ve-bb')].every(b => b.scrollWidth <= b.clientWidth));
  const mock = (fn, ...args) => page.evaluate(([fn, args]) => window.__bmvMock[fn](...args), [fn, args]);

  // ---------- Home: a dropped video edits itself, step by step ----------
  await page.goto(base);
  await page.getByRole('button', { name: 'Try the sample video' }).waitFor();
  await page.locator('input[type=file]').setInputFiles({ name: 'why-nobody-replies.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a real video') });
  await page.evaluate(() => {
    window.__seen = new Set(); window.__dots = 0;
    new MutationObserver(() => {
      const em = document.querySelector('.ve-vid .ve-vid-m em')?.textContent ?? '';
      if (/^Step \d+ of \d+$/.test(em)) window.__seen.add(em);
      window.__lines = window.__lines ?? new Set();
      const line = document.querySelector('.ve-vid .ve-vid-s')?.textContent; if (line) window.__lines.add(line);
      window.__dots = Math.max(window.__dots, document.querySelectorAll('.ve-vid .ve-dots i.b').length);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await page.getByRole('button', { name: 'Edit it with LinkedIn talking head' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-vid .ve-pill')?.textContent === 'Editing itself', null, { timeout: 90000 });
  await page.waitForFunction(() => document.querySelectorAll('.ve-vid .ve-dots i.g').length >= 2);
  await shot('60-home-editing-itself');
  await page.waitForFunction(() => document.querySelector('.ve-vid .ve-pill')?.textContent === 'Needs you', null, { timeout: 30000 });
  const ticks = await page.evaluate(() => ({ seen: [...window.__seen], lines: [...window.__lines], dots: window.__dots }));
  check(ticks.seen.length >= 4 && ticks.dots === 1, `the card ticked through the steps live (${ticks.seen.join(', ')})`);
  check(ticks.lines.some(l => /^Cut: \d+s removed$/.test(l)) && ticks.lines.includes('Colour: warm studio'), 'each finished step says what it did on the card');
  check(await page.locator('.ve-vid .ve-vid-m em').textContent() === 'For your yes' && await page.locator('.ve-vid-s').textContent() === 'Captions are worth a look', 'it ends on "Needs you", saying why');
  const id = (await page.evaluate(() => JSON.parse(localStorage.getItem('bmv:mock:projects'))))[0].id;
  const ran = await stored(id);
  check(ran.cuts.length > 5 && ran.cuts.every(c => c.by === 'workflow') && ran.look.lookId === 'warm-studio' && ran.graphics.length === 3 && ran.captions.on && ran.export.files['16:9'] && ran.approval.state === 'not-sent',
    'the workflow cut, coloured, added graphics and captions, and made the wide file');
  check(ran.steps.find(s => s.key === 'captions').status === 'review' && ran.steps.find(s => s.key === 'approval').status === 'needs-you', 'captions are marked worth a look, approval needs you');
  await quiet();
  await shot('61-home-needs-you');

  // Filter chips for the four states.
  const chip = text => page.locator('.ve-filters .ve-chip', { hasText: text });
  check(await page.locator('.ve-filters .ve-chip').count() === 5 && (await chip('Needs you').textContent()).endsWith('1'), 'filter chips count the videos in each state');
  await chip('Scheduled').click();
  check(await page.locator('.ve-vid').count() === 0 && (await page.locator('.ve-empty--f').textContent()).includes('No video is scheduled yet'), 'a state with no videos says so plainly');
  await shot('62-home-filter-empty');
  await page.getByRole('button', { name: 'Show all videos' }).click();
  await chip('Needs you').click();
  check(await page.locator('.ve-vid').count() === 1 && await chip('Needs you').getAttribute('aria-pressed') === 'true', '"Needs you" shows the video that needs you');
  await chip('All').click();

  // Review opens the editor at the first step marked for review.
  await page.getByRole('button', { name: /^Review “/ }).click();
  await page.locator('.ve-b[data-b=captions]').waitFor();
  check(/\/captions$/.test(page.url()), '"Review" opens the editor on the step that is worth a look');
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  check(await rail('captions').getAttribute('data-state') === 'review' && await rail('cut').getAttribute('title') === 'Cut: done by the workflow' && await rail('colour').getAttribute('title') === 'Colour: done by the workflow',
    'the rail says which steps were done by the workflow');
  await step('cut');
  check((await page.locator('.ve-who').textContent()) === 'Done by the workflow', 'the Cut bench says "Done by the workflow"');
  await page.locator('.ve-script .ve-w[data-i]:not(.is-cut)', { hasText: /^publish,$/ }).first().click();
  await page.keyboard.press('Delete');
  check(await rail('cut').getAttribute('title') === 'Cut: changed by you' && (await page.locator('.ve-who').textContent()) === 'Changed by you', 'after a cut by hand the rail and the bench say "Changed by you"');
  await quiet();
  await shot('63-rail-workflow-and-you');

  // ---------- Keyboard shortcuts sheet ----------
  await page.keyboard.press('?');
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
  const sheet = await page.locator('.ve-sheet').innerText();
  check(['Play or pause', 'Back 5 seconds', 'Forward 5 seconds', 'One frame back or forward', 'Split the video at the playhead', 'Undo', 'Redo', 'Move eight words', 'Remove a sound', 'Show this list'].every(t => sheet.includes(t)), '? opens the shortcuts sheet with every shortcut');
  check(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Close') && !BANNED.test(sheet.replace('?', '')), 'the sheet takes the focus');
  await shot('64-shortcuts');
  const before = (await docOf(id)).cuts.length;
  await page.keyboard.press('s');
  check((await docOf(id)).splits === undefined || (await docOf(id)).cuts.length === before, 'keys do not reach the editor while the sheet is open');
  await page.keyboard.press('Escape');
  check(await page.locator('.ve-sheet').count() === 0, 'Escape closes it');
  await page.locator('.ve-keys').click();
  await page.locator('.ve-sheet').waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  check(await page.evaluate(() => { const r = document.querySelector('.ve-sheet').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }), 'the sheet fits 1280x800');
  await shot('64a-shortcuts-1280');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Close' }).click();

  // ---------- Export: three shapes, framing, one file per shape ----------
  await step('export');
  await page.locator('.ve-shape').first().waitFor();
  const shapeRow = s => page.locator(`.ve-shape[data-shape="${s}"]`);
  check(await page.locator('.ve-shape').count() === 3 && (await shapeRow('16:9').locator('.ve-pill').textContent()) === 'Ready' && (await shapeRow('9:16').locator('.ve-pill').textContent()) === 'Not made yet', 'Export lists wide, tall and square, and which are made');
  check(await page.locator('.ve-frame.is-crop').count() === 0 && (await page.locator('.ve-frame-fits').count()) === 1, 'wide shows the whole picture');
  check(await oneInk() && await page.locator('.ve-bh .ve-h').textContent() === 'Ready for LinkedIn', 'one ink button on Export');
  await shot('65-export-wide');
  const boxBefore = await page.locator('.ve-bh').boundingBox();
  await shapeRow('9:16').locator('.ve-shape-pick').click();
  await page.locator('.ve-frame.is-crop[data-shape="9:16"]').waitFor();
  const boxAfter = await page.locator('.ve-bh').boundingBox();
  check(boxBefore.y === boxAfter.y && boxBefore.height === boxAfter.height && (await toast()).includes('Shape: Tall 9:16'), 'a toast moves nothing on the page');
  const geo = () => page.evaluate(() => {
    const f = document.querySelector('.ve-frame').getBoundingClientRect(), p = document.querySelector('.ve-pic').getBoundingClientRect();
    const cap = document.querySelector('.ve-cap span'), title = document.querySelector('.ve-g--title');
    return { ratio: f.width / f.height, picRatio: p.width / p.height, left: (f.left - p.left) / (p.width - f.width), fw: f.width, cap: cap ? parseFloat(getComputedStyle(cap).fontSize) : 0, title: title ? parseFloat(getComputedStyle(title).fontSize) : 0, covers: p.left <= f.left + 0.5 && p.right >= f.right - 0.5 && Math.abs(p.height - f.height) < 1 };
  });
  await page.locator('.ve-play').click();
  await page.waitForFunction(() => document.querySelector('.ve-cap span'), null, { timeout: 8000 });
  await page.locator('.ve-play').click();
  let g = await geo();
  check(Math.abs(g.ratio - 9 / 16) < 0.01 && Math.abs(g.picRatio - 16 / 9) < 0.02 && g.covers && Math.abs(g.left - 0.5) < 0.01, 'tall: the stage is 9:16 and the video is cropped around its middle');
  check(g.cap / g.fw > 0.05 && g.title / g.fw > 0.05, 'captions and graphics are redrawn larger for the tall shape');
  await quiet();
  await shot('66-export-tall');

  // Drag the picture, then the keyboard.
  const frame = await page.locator('.ve-cropdrag').boundingBox();
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width / 2 + 80, frame.y + frame.height * 0.4, { steps: 6 });
  await page.mouse.up();
  let d = await docOf(id);
  g = await geo();
  check(d.export.cropX < 0.42 && d.export.followFace === false && Math.abs(g.left - d.export.cropX) < 0.01 && g.covers, `dragging the video moves what is kept (now ${d.export.cropX})`);
  check((await toast()).includes('Framing changed'), 'the drag offers Undo');
  await shot('67-export-tall-framed');
  await page.locator('.ve-cropdrag').focus();
  await page.keyboard.press('ArrowRight');
  const nudged = (await docOf(id)).export.cropX;
  check(Math.abs(nudged - d.export.cropX - 0.05) < 0.002, 'the arrow keys move the framing too');
  const paused = await page.evaluate(() => document.querySelector('video').paused);
  await page.locator('.ve-cropdrag').click();
  check(paused && await page.evaluate(() => !document.querySelector('video').paused), 'a plain click on the video still plays it');
  await page.locator('.ve-play').click();
  // Keep the face centred: the honest version holds the middle.
  await page.getByRole('switch', { name: 'Keep the face centred' }).click();
  g = await geo();
  d = await docOf(id);
  check(d.export.followFace === true && Math.abs(g.left - 0.5) < 0.01 && (await page.locator('.ve-opt--flat small').textContent()).includes('holds the middle of the picture'), '"Keep the face centred" holds the middle, and says that is all it does for now');
  await page.getByRole('switch', { name: 'Keep the face centred' }).click();
  check(Math.abs((await geo()).left - nudged) < 0.01, 'switched off, your own framing is back');

  // Size: 4K only where the recording allows.
  check(await page.locator('.ve-chip', { hasText: '4K' }).isDisabled() && await page.locator('.ve-chip', { hasText: '720p' }).isEnabled(), '4K is not offered for a small recording');
  await page.locator('.ve-chip', { hasText: '720p' }).click();
  check((await docOf(id)).export.height === 720, 'the size is kept with the video');
  await quiet();
  check(await oneInk(), 'still one ink button');
  await page.getByRole('button', { name: 'Make the tall video' }).click();
  await shapeRow('9:16').locator('.ve-exp-bar').waitFor();
  await shot('68-export-tall-making');
  await shapeRow('9:16').getByRole('link', { name: 'Download the tall video' }).waitFor({ timeout: 15000 });
  d = await stored(id);
  check(d.export.files['9:16'].height === 720 && d.export.files['16:9'] && Object.keys(d.export.files).length === 2, 'one file is kept for each shape that was made');
  await shapeRow('9:16').getByRole('button', { name: 'Play it' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2);
  const player = await page.evaluate(() => { const v = document.querySelector('.ve-exp-video').getBoundingClientRect(); return v.width / v.height; });
  check(Math.abs(player - 9 / 16) < 0.02 && (await shapeRow('9:16').getByRole('link').getAttribute('download')).endsWith('tall.mp4'), 'the tall file plays in its own shape and downloads under its own name');
  await page.waitForTimeout(300);
  await shot('69-export-tall-ready');
  await shapeRow('9:16').getByRole('button', { name: 'Close' }).click();
  await shapeRow('1:1').locator('.ve-shape-pick').click();
  await page.locator('.ve-frame.is-crop[data-shape="1:1"]').waitFor();
  g = await geo();
  check(Math.abs(g.ratio - 1) < 0.01 && g.covers, 'square: the stage is 1:1');
  await quiet();
  await shot('70-export-square');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await fits(), 'Export fits 1280x800');
  await shot('70a-export-1280');
  await page.setViewportSize({ width: 1440, height: 900 });
  await shapeRow('16:9').locator('.ve-shape-pick').click();
  await page.locator('.ve-chip', { hasText: '1080p' }).click();
  await quiet();

  // ---------- Schedule, before the yes ----------
  await step('schedule');
  await page.locator('.ve-b[data-schedule=none]').waitFor();
  await page.locator('.ve-chan .ve-pill', { hasText: 'Not connected yet' }).first().waitFor();
  check(await page.locator('.ve-bh .ve-h').textContent() === 'Posts as soon as it is approved' && await page.getByRole('switch', { name: 'Post to LinkedIn' }).getAttribute('aria-checked') === 'true', 'Schedule starts with the channel the workflow chose');
  check(await page.locator('.ve-chan .ve-pill', { hasText: 'Not connected yet' }).count() === 3, 'every channel says "Not connected yet"');
  await page.getByRole('button', { name: 'On a set day' }).click();
  d = await docOf(id);
  const slot = shared.nextSlot(new Date(), 'tue', '09:00');
  check(d.schedule.when === 'weekly' && await page.locator('.ve-bh .ve-h').textContent() === `Posts ${shared.whenDay(slot)}`, 'a set day: the next Tuesday 9:00');
  check((await page.locator('.ve-post').textContent()).includes(shared.whenLong(slot)) && (await page.locator('.ve-post .ve-pill').textContent()) === 'Waiting for the yes', 'the list says what goes where and when');
  const draft = await mock('draft', id);
  check(await page.getByLabel('Post title').inputValue() === draft.title && await page.getByLabel('Post description').inputValue() === draft.description && draft.title.length > 8, `the post text is drafted from the transcript (“${draft.title}”)`);
  await page.getByLabel('Post title').fill('Why nobody replies');
  check((await docOf(id)).schedule.title === 'Why nobody replies', 'the post title can be edited');
  await page.getByRole('button', { name: 'Write it again from the video' }).click();
  check(await page.getByLabel('Post title').inputValue() === draft.title, 'and written again from the video');
  await quiet();
  await page.getByRole('button', { name: 'Connect LinkedIn' }).click();
  check((await page.locator('.ve-conn-needs').textContent()).includes('sign in to LinkedIn once') && await page.locator('.ve-chan .ve-pill--green').count() === 0, '"Connect" says what will be needed and connects nothing');
  await shot('71-schedule-before');
  await page.getByRole('button', { name: 'Close' }).click();

  // ---------- Approval: not sent ----------
  await page.getByRole('button', { name: 'Review and approve' }).click();
  await page.locator('.ve-b[data-approval=not-sent]').waitFor();
  d = await docOf(id);
  const lines = shared.whatWasDone(d, { looks: [] });
  const shown = await page.locator('.ve-done li > span:not(.ve-st)').allTextContents();
  check(shown.length === 7 && shown.every((t, i) => t === lines[i].text) && /^\d+ seconds removed: \d+ fillers, \d+ silences, \d+ retakes?, 1 cut by hand$/.test(shown[0]), `"What was done" is built from the video (${shown[0]})`);
  check(await page.locator('.ve-done li').first().getAttribute('title') === 'Changed by you' && await page.locator('.ve-done li').nth(1).getAttribute('title') === 'Done by the workflow', 'each line says whose work it is');
  check((await page.locator('.ve-when h4').textContent()) === `Posts to LinkedIn on ${shared.whenDay(slot)}`, 'it says where and when it will post');
  await page.getByLabel('Who approves').fill('Emma Clarke');
  await page.locator('.ve-apwho .ve-chip', { hasText: 'Slack' }).click();
  d = await docOf(id);
  check(d.approval.approver === 'Emma Clarke' && d.approval.via === 'slack' && await page.locator('.ve-bh .ve-h').textContent() === 'Ask Emma for a yes', 'who approves can be changed');
  const msg = shared.approvalMessage(d, new Date());
  const slack = await page.locator('.ve-slack').innerText();
  check([msg.from, msg.text, msg.title, msg.detail, ...msg.actions].every(t => slack.includes(t)) && msg.text === 'Emma, a video is ready for your yes.', 'the Slack picture shows exactly the message that will be sent');
  check(await page.locator('.ve-lab--row .ve-pill').textContent() === 'Not connected yet', 'and that Slack is not connected yet');
  check(await oneInk(), 'one ink button: "Send for approval"');
  await quiet();
  await shot('72-approval-not-sent');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await fits(), 'Approval fits 1280x800');
  await shot('72a-approval-1280');
  await page.setViewportSize({ width: 1440, height: 900 });

  // The editor stops answering: the request fails plainly and nothing changes.
  await mock('offline', true);
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-toast.is-on')?.textContent.includes('could not be sent'));
  check((await docOf(id)).approval.state === 'not-sent', 'when the editor is not answering, sending fails with a plain reason');
  await mock('offline', false);

  // ---------- Approval: sent ----------
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await page.locator('.ve-b[data-approval=sent]').waitFor();
  d = await stored(id);
  const link = await page.getByLabel('Approval link').inputValue();
  check(d.approval.state === 'sent' && d.approval.token && link.endsWith(`#/approve/${id}/${d.approval.token}`), 'sending makes the approval link');
  check(await page.locator('.ve-bh .ve-h').textContent() === 'Waiting for Emma’s yes' && await rail('approval').locator('i').textContent() === 'Pass the link on' && await page.getByLabel('Who approves').isDisabled(), 'the step waits for Emma');
  // Slack is not connected in the mock either: the editor must say the request reached nobody, and give the link.
  check(d.approval.delivery?.sent === false && await page.locator('.ve-when.is-wait').getAttribute('data-delivery') === 'none' && (await page.locator('.ve-when.is-wait .ve-pill').textContent()) === 'Not sent to Slack' && (await page.locator('.ve-when.is-wait').innerText()).includes('Give Emma this link yourself'), 'with Slack not connected it says "Not sent to Slack" and asks you to pass the link on');
  check(await oneInk(), 'one ink button: "Copy the link"');
  await quiet();
  await shot('73-approval-sent');

  // ---------- The approver's page, on a phone ----------
  const phone = await context.newPage();
  watch(phone);
  await phone.setViewportSize({ width: 375, height: 800 });
  await phone.goto(link);
  await phone.locator('.ve-ap-h1').waitFor();
  await phone.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2, null, { timeout: 20000 });
  check(await phone.locator('.ve-ap-h1').textContent() === 'For your yes, Emma' && await phone.locator('.ve-done li').count() === 7, 'the approval page shows the finished video and what was done');
  check(await phone.locator('.ve-top, .ve-rail, .ve-tl').count() === 0, 'and nothing of the editor');
  check((await phone.locator('.ve-when h4').textContent()).startsWith('Posts to LinkedIn on Tuesday'), 'it says where and when it posts');
  const narrow = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ve-ap *')].every(el => el.getBoundingClientRect().right <= innerWidth + 0.5));
  check(await narrow(phone), 'nothing runs off a 375 px screen');
  check(await oneInk(phone) && await phone.locator('.ve-btn--ink').textContent() === 'Approve', 'one ink button: "Approve"');
  await shot('74-approve-phone', phone);
  await phone.evaluate(() => document.querySelector('.ve-ap').scrollTo(0, 9999));
  await shot('74a-approve-phone-lower', phone);
  await phone.keyboard.press('Tab'); // the video's own controls take the first stops in some engines; the buttons must follow in order
  const order = await phone.evaluate(() => [...document.querySelectorAll('.ve-ap button')].map(b => b.textContent));
  check(order.indexOf('Approve') < order.indexOf('Ask for changes'), 'Approve comes before "Ask for changes" in the focus order');

  // Ask for changes, with notes pinned to the video's time.
  await phone.getByRole('button', { name: 'Ask for changes' }).click();
  check(await phone.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'What should change'), 'the note field takes the focus');
  await phone.evaluate(() => new Promise(done => { const v = document.querySelector('.ve-exp-video'); v.addEventListener('seeked', done, { once: true }); v.currentTime = 3.2; }));
  await phone.locator('.ve-ap-pin .ve-chip', { hasText: 'Pin to 0:03' }).waitFor();
  await phone.getByLabel('What should change').fill('make the title bigger');
  await phone.getByRole('button', { name: 'Add another' }).click();
  check((await phone.locator('.ve-notes .ve-noteb').innerText()).replace(/\s+/g, ' ').trim() === '0:03 make the title bigger', 'a note is pinned to the moment the video stands at');
  await phone.locator('.ve-ap-pin .ve-chip').click();
  await phone.getByLabel('What should change').fill('Lovely pace otherwise');
  check(await oneInk(phone) && await phone.locator('.ve-btn--ink').textContent() === 'Send 2 notes' && await narrow(phone), 'while asking, the one ink button sends the notes');
  await phone.locator('.ve-btn--ink').scrollIntoViewIfNeeded();
  await shot('75-approve-phone-asking', phone);
  await phone.getByRole('button', { name: 'Send 2 notes' }).click();
  await phone.locator('.ve-when.is-wait').waitFor();
  check((await phone.locator('.ve-when h4').textContent()) === 'Your notes are with the team' && await phone.locator('.ve-notes li').count() === 2, 'after "Ask for changes" the page shows the notes it sent');
  await shot('76-approve-phone-notes-sent', phone);

  // Back in the editor: the notes, each one a jump to its time, and the video needs you again.
  await page.bringToFront();
  await page.locator('.ve-b[data-approval=changes-asked]').waitFor({ timeout: 8000 });
  d = await stored(id);
  check(d.status === 'needs-you' && d.approval.notes.length === 2 && d.approval.notes[0].tOut === 3.2 && d.approval.notes[1].tOut === undefined, 'the notes arrive in the editor and the video needs you again');
  check(await page.locator('.ve-bh .ve-h').textContent() === 'Emma asked for changes' && await rail('approval').locator('i').textContent() === 'Changes asked' && await rail('approval').getAttribute('data-state') === 'needs', 'the Approval step shows it');
  await page.locator('button.ve-noteb').click();
  const want = shared.outToSource(3.2, d.cuts, d.media.duration);
  await page.waitForFunction(t => Math.abs(document.querySelector('.ve-stage video').currentTime - t) < 0.05, want);
  check(await page.locator('button.ve-noteb').count() === 1 && await page.locator('div.ve-noteb').count() === 1, 'a pinned note jumps the video to its moment');
  check(await oneInk(), 'one ink button: "Send again for approval"');
  await quiet();
  await shot('77-approval-changes-asked');

  // Send again: the old link is closed, the new one approves.
  await page.getByRole('button', { name: 'Send again for approval' }).click();
  await page.locator('.ve-b[data-approval=sent]').waitFor();
  const link2 = await page.getByLabel('Approval link').inputValue();
  await phone.bringToFront();
  await phone.reload();
  await phone.locator('.ve-ap-note h2').waitFor();
  check(link2 !== link && await phone.locator('.ve-ap-note h2').textContent() === 'This request is not open any more', 'an old link says the request is not open any more');
  await shot('78-approve-phone-gone', phone);
  await phone.evaluate(() => window.__bmvMock.offline(true));
  await phone.goto(link2);
  await phone.reload();
  await phone.getByRole('button', { name: 'Look again' }).waitFor();
  check(await phone.locator('.ve-ap-note h2').textContent() === 'The editor is not answering', 'when the editor is not answering the page says so');
  await shot('79-approve-phone-failed', phone);
  await phone.evaluate(() => window.__bmvMock.offline(false));
  await phone.getByRole('button', { name: 'Look again' }).click();
  await phone.getByRole('button', { name: 'Approve' }).waitFor();
  await phone.setViewportSize({ width: 1440, height: 900 });
  await phone.waitForFunction(() => document.querySelector('.ve-exp-video')?.readyState >= 2, null, { timeout: 20000 });
  check(await phone.evaluate(() => { const v = document.querySelector('.ve-ap-video').getBoundingClientRect(), s = document.querySelector('.ve-ap-side').getBoundingClientRect(); return s.left > v.right && Math.abs(s.top - v.top) < 2 && document.documentElement.scrollWidth <= innerWidth; }), 'on a laptop the video and the decision sit side by side');
  await shot('80-approve-laptop', phone);
  await phone.setViewportSize({ width: 1280, height: 800 });
  await shot('80a-approve-1280', phone);
  await phone.setViewportSize({ width: 375, height: 800 });
  await phone.getByRole('button', { name: 'Approve' }).click();
  await phone.locator('.ve-when.is-ok').waitFor();
  const when = shared.whenLong(slot);
  check(await phone.locator('.ve-when h4').textContent() === when && (await phone.locator('.ve-when .ve-pill').textContent()) === 'Scheduled' && await phone.locator('.ve-btn--ink').count() === 0, `after Approve the page shows the scheduled day and time (${when})`);
  check((await phone.locator('.ve-when p').textContent()).includes('LinkedIn is not connected yet') && await narrow(phone), 'and is honest that LinkedIn is not connected yet');
  check(!BANNED.test(await phone.locator('.ve-ap').innerText()), 'no forbidden words on the approval page');
  await shot('81-approve-phone-approved', phone);

  // ---------- Approved and scheduled, in the editor ----------
  await page.bringToFront();
  await page.locator('.ve-b[data-approval=approved]').waitFor({ timeout: 8000 });
  d = await stored(id);
  check(d.status === 'scheduled' && d.schedule.state === 'scheduled' && new Date(d.schedule.at).getTime() === slot.getTime(), 'the video is scheduled for the slot');
  check(await page.locator('.ve-bh .ve-h').textContent() === 'Approved and scheduled' && await page.locator('.ve-when h4').textContent() === when && await page.locator('.ve-top .ve-pill--violet').textContent() === `Scheduled · ${shared.whenShort(slot)}`, 'the editor shows it, with the day in the top bar');
  check(await rail('schedule').getAttribute('data-state') === 'sched' && await rail('approval').getAttribute('data-state') === 'done' && await page.locator('.ve-btn--ink:visible').count() === 0, 'the rail marks Approval done and Schedule scheduled');
  await shot('82-approval-approved');
  await step('schedule');
  await page.locator('.ve-b[data-schedule=scheduled]').waitFor();
  check(await page.locator('.ve-bh .ve-h').textContent() === `Scheduled for ${shared.whenDay(slot)}` && (await page.locator('.ve-post .ve-pill').textContent()) === 'Scheduled' && (await page.locator('.ve-post-n').textContent()).includes('LinkedIn is not connected yet, so this waits here'), 'Schedule: scheduled, waiting for LinkedIn to be connected');
  await shot('83-schedule-scheduled');

  // A second channel and another day plan the posts again.
  await page.getByRole('switch', { name: 'Post to YouTube' }).click();
  await page.locator('.ve-chip--day', { hasText: 'Thu' }).click();
  await page.locator('.ve-post[data-channel="YouTube"][data-state=scheduled]').waitFor({ timeout: 8000 });
  await saved();
  const thu = shared.nextSlot(new Date(), 'thu', '09:00');
  await page.waitForFunction(h => document.querySelector('.ve-bh .ve-h')?.textContent === h, `Scheduled for ${shared.whenDay(thu)}`, { timeout: 8000 });
  d = await stored(id);
  check(d.schedule.posts.length === 2 && d.schedule.posts.every(p => new Date(p.at).getTime() === thu.getTime()), 'a new channel and a new day plan the posts again');
  await quiet();

  // Failed, with the plain reason and the one button that fixes it.
  await mock('fail', id, 'LinkedIn', 'LinkedIn did not accept the video.', 'retry');
  const li = page.locator('.ve-post[data-channel="LinkedIn"]');
  await page.locator('.ve-b[data-schedule=failed]').waitFor({ timeout: 8000 });
  check((await li.locator('.ve-pill').textContent()) === 'Did not post' && (await li.locator('.ve-post-n--bad span').textContent()) === 'LinkedIn did not accept the video. Nothing was posted.' && await li.locator('button').count() === 1, 'a post that did not go out gives the reason and one button');
  check(await rail('schedule').getAttribute('data-state') === 'failed' && await page.locator('.ve-top .ve-pill--red').count() === 1 && (await stored(id)).status === 'needs-you', 'and the video needs you');
  await shot('84-schedule-failed');
  await li.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.ve-b[data-schedule=scheduled]').waitFor({ timeout: 8000 });
  check((await stored(id)).status === 'scheduled', '"Try again" puts it back in line');
  await mock('fail', id, 'LinkedIn', 'The finished video is missing.', 'export');
  await li.getByRole('button', { name: 'Make the video again' }).click();
  check(/\/export$/.test(page.url()), 'a missing file sends you to Export');
  await step('schedule');
  await mock('fail', id, 'LinkedIn', 'LinkedIn is no longer connected.', 'connect');
  await li.getByRole('button', { name: 'What connecting needs' }).click();
  check((await li.locator('.ve-conn-needs').textContent()).includes('sign in to LinkedIn once'), 'a lost connection says what connecting needs');
  await mock('fail', id, 'LinkedIn', 'LinkedIn did not accept the video.', 'retry');
  await li.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.ve-b[data-schedule=scheduled]').waitFor({ timeout: 8000 });

  // Posted: by hand for LinkedIn; YouTube when its time comes and it is connected (the checks pretend both).
  await quiet();
  await li.getByRole('button', { name: 'I posted it myself' }).click();
  await page.locator('.ve-post[data-channel="LinkedIn"][data-state=posted]').waitFor({ timeout: 8000 });
  check((await stored(id)).status === 'scheduled', 'one channel posted, the other still scheduled');
  await mock('connect', 'YouTube');
  await mock('due', id);
  await page.locator('.ve-b[data-schedule=posted]').waitFor({ timeout: 8000 });
  d = await stored(id);
  check(d.status === 'posted' && await page.locator('.ve-bh .ve-h').textContent() === 'Posted' && await rail('schedule').locator('i').textContent() === 'Posted' && await page.locator('.ve-top .ve-pill--green').textContent() === 'Posted', 'when every channel has posted, the video is posted');
  await quiet();
  await shot('85-schedule-posted');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await fits(), 'Schedule fits 1280x800');
  await shot('85a-schedule-1280');
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---------- Repurpose: sibling videos on the same recording ----------
  await step('repurpose');
  await page.locator('.ve-repc').first().waitFor();
  const card = c => page.locator(`.ve-repc[data-channel="${c}"]`);
  check(await card('Reels 9:16').count() === 1 && await card('YouTube Shorts').count() === 1 && await card('LinkedIn').count() === 0, 'Repurpose offers the other channels');
  check((await card('Reels 9:16').locator('small').textContent()).startsWith('Runs the Reels 9:16 workflow:'), 'each one says which workflow will edit it');
  await shot('86-repurpose');
  if (await card('Reels 9:16').locator('.ve-pill').textContent() !== 'Picked') await card('Reels 9:16').locator('.ve-repc-pick').click();
  for (const c of ['YouTube Shorts', 'YouTube']) if (await card(c).count() && await card(c).locator('.ve-pill').textContent() === 'Picked') await card(c).locator('.ve-repc-pick').click();
  check(await page.getByRole('button', { name: 'Make 1 version' }).count() === 1 && await oneInk(), 'pick one channel: "Make 1 version"');
  await page.getByRole('button', { name: 'Make 1 version' }).click();
  await card('Reels 9:16').locator('.ve-pill', { hasText: 'Editing itself' }).waitFor({ timeout: 8000 });
  await shot('87-repurpose-editing-itself');
  await card('Reels 9:16').locator('.ve-pill', { hasText: 'Needs you' }).waitFor({ timeout: 30000 });
  const all = await page.evaluate(() => JSON.parse(localStorage.getItem('bmv:mock:projects')));
  const sib = all.find(p => p.parentId === id);
  check(sib && sib.channel === 'Reels 9:16' && sib.workflowId === 'wf-reels' && sib.media.id === (await stored(id)).media.id && sib.export.aspect === '9:16' && sib.export.files['9:16'] && sib.captions.style === 'bold-pop', 'the new version shares the recording and was edited by the Reels workflow');
  check(await rail('repurpose').locator('i').textContent() === '1 version' && await rail('repurpose').getAttribute('data-state') === 'done', 'the rail counts the versions');
  await quiet();
  await shot('88-repurpose-made');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await fits(), 'Repurpose fits 1280x800');
  await shot('88a-repurpose-1280');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Open the Reels 9:16 version' }).click();
  await page.waitForFunction(sid => location.hash.includes(sid), sib.id);
  await page.waitForFunction(() => document.querySelector('.ve-stage video')?.readyState >= 2);
  await step('export');
  check(await page.locator('.ve-frame.is-crop[data-shape="9:16"]').count() === 1 && (await shapeRow('9:16').locator('.ve-pill').textContent()) === 'Ready', 'the version opens as its own video, tall');
  await page.waitForTimeout(300);
  await shot('89-version-export');
  await step('repurpose');
  await page.locator('[data-original]').waitFor();
  check((await page.locator('[data-original] b').textContent()) === 'This is the Reels 9:16 version' && (await page.locator('[data-original] .ve-pill').textContent()) === 'Posted', 'a version links back to the original and shows its state');
  await shot('90-version-repurpose');

  // The version that has no finished file cannot be sent: the button says what to do first.
  await page.evaluate(sid => { const list = JSON.parse(localStorage.getItem('bmv:mock:projects')); const p = list.find(x => x.id === sid); delete p.export.files; delete p.export.file; delete p.export.renderedAt; p.updatedAt = new Date().toISOString(); localStorage.setItem('bmv:mock:projects', JSON.stringify(list)); }, sib.id);
  await page.reload();
  await page.locator('.ve-b[data-b=repurpose]').waitFor();
  await step('approval');
  check(await page.locator('.ve-btn--ink').textContent() === 'Make the video first' && await oneInk(), 'with no finished video, Approval asks for it first');
  await shot('91-approval-no-file');
  await page.locator('.ve-btn--ink').click();
  check(/\/export$/.test(page.url()), 'and takes you to Export');

  // ---------- Home again: every state on a card ----------
  await page.locator('.ve-nav button', { hasText: 'Home' }).click();
  await page.locator('.ve-vidw[data-status=posted]').waitFor();
  check(await page.locator('.ve-vid').count() === 2 && await page.locator('.ve-vid-ch').textContent() === 'Reels 9:16' && (await chip('Posted').textContent()).endsWith('1'), 'Home shows both versions, each with its own state');
  await page.waitForTimeout(300);
  await shot('92-home-versions');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Home fits 1280 wide');
  await shot('92a-home-1280');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.ve-vidw[data-status=posted] .ve-vid').click();
  await page.locator('.ve-b[data-b=schedule]').waitFor();
  check(/\/schedule$/.test(page.url()), 'a posted video opens on Schedule');

  check(!BANNED.test(await page.locator('.ve-app').innerText()), 'no forbidden words or exclamation marks on screen');
  check(problems.length === 0, `no console errors${problems.length ? ': ' + problems.join(' | ') : ''}`);
  await browser.close();
}
