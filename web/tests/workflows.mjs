// The workflow builder: every interaction, saved through the library. Called from run.mjs.
import { join } from 'node:path';

const BANNED = /seamless|powerful|unlock|supercharge|revolutionary|magic|prompt|token|\bmodel\b|\bAPI\b|AI-powered|!/i;

export async function workflows(name, engine, { base, shots, check, shared }) {
  console.log(`\n${name}: workflow builder`);
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', e => problems.push(String(e)));
  const shot = file => page.screenshot({ path: join(shots, `${name}-${file}.png`) });
  const library = () => page.evaluate(() => JSON.parse(localStorage.getItem('bmv:mock:library') ?? 'null'));
  const toast = () => page.locator('.ve-toast.is-on').textContent();
  const quiet = () => page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  const say = key => page.locator(`.ve-recipe [data-say=${key}]`).innerText();
  const openStep = async key => { await page.locator(`.ve-rail--edit [data-wstep=${key}] .ve-step-main`).click(); await page.locator(`.ve-panel[data-panel=${key}]`).waitFor(); };
  const stepSwitch = key => page.getByRole('switch', { name: `${shared.STEP_NAMES[key]} step` });
  const chip = text => page.locator('.ve-panel .ve-chip', { hasText: text }).first();
  const save = page.getByRole('button', { name: 'Save workflow' });
  const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ve-panel, .ve-recipe, .ve-rail--edit, .ve-wfhead')].every(el => el.scrollWidth <= el.clientWidth + 1));

  await page.goto(base);
  await page.getByRole('button', { name: 'Try the sample video' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-vid .ve-pill')?.textContent === 'Needs you', null, { timeout: 90000 });
  // A reload reads the library again, now that one video uses a workflow.
  await page.reload();
  await page.locator('.ve-nav button', { hasText: 'Workflows' }).click();
  await page.locator('.ve-t1').waitFor();

  // ---- The screen as it opens ----
  check(await page.locator('.ve-wfi').count() === 3 && await page.locator('.ve-t1').textContent() === 'LinkedIn talking head', 'the three workflows are listed and the first is open');
  check((await page.locator('.ve-wfi').first().innerText()).includes('Used on 1 video') && (await page.locator('.ve-wfi').nth(1).innerText()).includes('Not used yet'), 'each says how many videos use it');
  check(await page.locator('.ve-rail--edit .ve-step').count() === 10 && await page.locator('.ve-rail--edit .ve-sw').count() === 10, 'the rail has the ten steps, each with a switch');
  check(await save.isDisabled() && await page.locator('.ve-btn--ink').count() === 1, 'one ink button, "Save workflow", asleep until something changes');
  check(await stepSwitch('approval').isDisabled(), 'Approval cannot be switched off');
  const sentences = await page.locator('.ve-recipe [data-say]').allInnerTexts();
  check(sentences.length === 10 && sentences[0].endsWith('Cut filler words, silences over 1 second and retakes, keeping the best take.') && sentences[2].endsWith('Correct the colour, then apply Warm studio.'), 'the whole workflow is written out in plain words');
  await shot('40-workflows');

  // ---- A switch, and the unsaved state ----
  await stepSwitch('voice').click();
  check(await page.locator('.ve-wfhead .ve-pill').textContent() === 'Unsaved changes' && await save.isEnabled(), 'a change marks the workflow as unsaved and wakes the Save button');
  check((await say('voice')).includes('Skipped') && await page.locator('.ve-rail--edit [data-wstep=voice]').evaluate(el => el.classList.contains('is-off')) && await page.locator('.ve-panel .ve-who').textContent() === 'Skipped in this workflow', 'a step switched off is struck through and marked skipped');
  check((await page.locator('.ve-wfi').first().innerText()).includes('Not saved'), 'the list marks it too');
  await stepSwitch('voice').click();
  check(await page.locator('.ve-wfhead .ve-pill').count() === 0 && await save.isDisabled(), 'switching it back leaves nothing to save');

  // ---- Validation in plain words: every step off ----
  for (const key of shared.STEP_KEYS) if (key !== 'approval' && key !== 'repurpose') await stepSwitch(key).click();
  check(await page.locator('.ve-wfstops').innerText().then(t => t.includes('Every step is switched off, so this workflow would change nothing.')), 'with every step off the screen says why it cannot be saved');
  await shot('41-workflows-all-off');
  await save.click();
  check((await toast()).startsWith('Every step is switched off') && (await library()) === null, 'and Save refuses, in the same words, without touching the library');
  for (const key of shared.STEP_KEYS) if (key !== 'approval' && key !== 'repurpose') await stepSwitch(key).click();
  check(await page.locator('.ve-wfstops').count() === 0, 'switched back on, the warning goes');

  // ---- Each step's choices, and the sentence each one writes ----
  await openStep('cut');
  check(await page.locator('.ve-panel h2').textContent() === 'What should be cut', 'Cut asks what should be cut');
  await chip('Filler words').click();
  await chip('2 seconds').click();
  check((await say('cut')).endsWith('Cut silences over 2 seconds and retakes, keeping the best take.'), 'Cut: kinds and the length of silence');
  await chip('Silences').click();
  await chip('Retakes').click();
  check((await say('cut')).endsWith('Cut nothing.') && (await page.locator('.ve-wfstops').innerText()).includes('Cut is on, but nothing is chosen to take out.'), 'Cut on with nothing chosen is caught');
  await chip('Filler words').click();
  check(await page.locator('.ve-wfstops').count() === 0 && (await say('cut')).endsWith('Cut filler words.'), 'and cleared by choosing one');

  await openStep('voice');
  await chip('Studio clean').click();
  check((await say('voice')).endsWith('Give the voice a studio clean.'), 'Voice: how clean');

  await openStep('colour');
  await page.waitForFunction(() => { const c = document.querySelector('.ve-panel .ve-look[data-look=look-brand] canvas'); if (!c) return false; const px = c.getContext('2d').getImageData(60, 60, 1, 1).data; return px[3] === 255; });
  const cards = await page.locator('.ve-panel .ve-look b').allTextContents();
  check(cards.join('|') === 'Clean daylight|Warm studio|Soft film|Cool boardroom|Brand look|No look', 'Colour offers the built-in looks, the saved look and no look, each with its picture');
  const differ = await page.evaluate(() => { const px = id => [...document.querySelector(`.ve-look[data-look=${id}] canvas`).getContext('2d').getImageData(100, 40, 1, 1).data].join(); return px('warm-studio') !== px('cool-boardroom') && px('look-brand') !== px('none'); });
  check(differ, 'the pictures really show each look');
  await shot('42-workflows-colour');
  await page.locator('.ve-look[data-look=look-brand]').click();
  check((await say('colour')).endsWith('Correct the colour, then apply Brand look.') && await page.locator('.ve-rail--edit [data-wstep=colour] i').textContent() === 'Brand look', 'Colour: a saved look can be chosen');
  await chip('Correct the footage').click();
  check((await say('colour')).endsWith('Apply Brand look.'), 'Colour: correction on or off');

  await openStep('graphics');
  await chip('Brand intro').click();
  check((await say('graphics')).endsWith('Add name titles and logo in the corner.'), 'Graphics: which ones');

  await openStep('captions');
  await chip('Bold pop').click();
  await chip('Hindi').click();
  check((await say('captions')).endsWith('Caption it in Hindi, Bold pop style.') && (await page.locator('.ve-wfnote').innerText()).includes('Hindi captions need a speech key.'), 'Captions: style and language, with a plain note where a key is needed');
  await chip('As spoken').click();
  check((await say('captions')).endsWith('Caption it in the words as spoken, Bold pop style.'), 'Captions: as spoken');

  await openStep('music');
  check(await page.locator('.ve-panel .ve-keytag').count() === 3 && (await page.locator('.ve-wfnote').innerText()).includes('needs a music key'), 'Music: the styles are marked as needing a key');
  await shot('43-workflows-music');
  await chip('Your own track').click();
  check((await page.locator('.ve-wfstops').innerText()).includes('Choose the track this workflow should use'), 'Music: your own track asks for the track');
  const tone = new Float32Array(16000 * 2).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 330 * i) / 16000));
  await page.locator('input[aria-label="The workflow’s music file"]').setInputFiles({ name: 'Our theme.wav', mimeType: 'audio/wav', buffer: Buffer.from(shared.wavBytes([tone], 16000)) });
  await page.waitForFunction(() => document.querySelector('.ve-wftrack b')?.textContent === 'Our theme');
  await chip('Keep one level').click();
  check(await page.locator('.ve-wfstops').count() === 0 && (await say('music')).endsWith('Lay your own track, “Our theme”, under the speech at one steady level. Add a few small sound effects.'), 'Music: a picked track, its level under speech, and sound effects');
  await chip('No music').click();
  await page.locator('.ve-panel .ve-chip', { hasText: /^None$/ }).click();
  check((await say('music')).endsWith('No music and no sound effects.') && (await page.locator('.ve-wfstops').innerText()).includes('Music is on, but there is no music and no sound effects.'), 'Music on with nothing in it is caught');
  await chip('A few small hits').click();
  check((await say('music')).endsWith('No music. Add a few small sound effects.'), 'Music: sound effects alone');

  await openStep('export');
  await chip('Tall 9:16').click();
  await chip('4K').click();
  check((await say('export')).endsWith('Export tall 9:16 at 4K.'), 'Export: shape and size');

  await openStep('approval');
  await page.getByPlaceholder('Their name').fill('Emma Clarke');
  await chip('Slack').click();
  check((await say('approval')).endsWith('Ask Emma Clarke for a yes in Slack.') && (await page.locator('.ve-wfnote').innerText()).includes('Slack is not connected yet.') && await page.locator('.ve-rail--edit [data-wstep=approval] i').textContent() === 'Emma', 'Approval: who says yes and where they are asked');
  check((await page.locator('.ve-panel .ve-who').innerText()).trim() === 'Always on', 'Approval is always on');
  await shot('44-workflows-approval');

  await openStep('schedule');
  await chip('YouTube').click();
  await chip('On a set day').click();
  await page.getByRole('button', { name: 'Thursday' }).click();
  await page.getByRole('textbox', { name: 'Time' }).fill('17:30');
  check((await say('schedule')).endsWith('Post to YouTube on Thursday at 17:30.'), 'Schedule: channel, day and time');
  await shot('45-workflows-schedule');
  await stepSwitch('export').click();
  check((await page.locator('.ve-wfstops').innerText()).includes('Schedule needs Export'), 'Schedule without Export is caught');
  await stepSwitch('export').click();

  await openStep('repurpose');
  await stepSwitch('repurpose').click();
  check((await page.locator('.ve-wfstops').innerText()).includes('Pick at least one other channel'), 'Repurpose on with no channel is caught');
  await chip('Reels 9:16').click();
  await chip('YouTube Shorts').click();
  check((await page.locator('.ve-wfstops').innerText()).includes('Pick the workflow that makes the YouTube Shorts version.'), 'each channel needs the workflow that makes it');
  await page.getByLabel('Workflow for YouTube Shorts').selectOption({ label: 'YouTube long form' });
  check((await say('repurpose')).endsWith('Then make it again for Reels 9:16 with the “Reels 9:16” workflow and YouTube Shorts with the “YouTube long form” workflow.') && await page.locator('.ve-wfstops').count() === 0, 'Repurpose: channels, and which workflow each uses');
  await shot('46-workflows-repurpose');

  // ---- Save, through the library ----
  const all = await page.locator('.ve-recipe [data-say]').allInnerTexts();
  check(all.every(t => !/undefined|NaN|\[object|  /.test(t)), 'every sentence reads cleanly with these choices');
  await save.click();
  await page.waitForFunction(() => document.querySelector('.ve-toast.is-on')?.textContent.includes('saved. New videos will use it.'));
  let lib = await library();
  const kept = lib.workflows.find(w => w.id === 'wf-linkedin');
  const choice = key => kept.steps.find(s => s.key === key).choice;
  check(choice('cut').fillers === true && choice('cut').silences === false && choice('voice').clean === 'studio' && choice('colour').look === 'look-brand' && choice('colour').correct === false
    && choice('graphics').intro === false && choice('captions').language === 'source' && choice('music').style === 'none' && choice('export').aspect === '9:16' && choice('export').height === 2160
    && choice('approval').approver === 'Emma Clarke' && choice('approval').via === 'slack' && choice('schedule').channel === 'YouTube' && choice('schedule').day === 'thu' && choice('schedule').time === '17:30'
    && choice('repurpose').targets === 'Reels 9:16|YouTube Shorts' && choice('repurpose')['use:YouTube Shorts'] === 'wf-youtube', '"Save workflow" writes every choice to the library');
  check(lib.looks.length === 1 && await save.isDisabled() && await page.locator('.ve-wfhead .ve-pill').count() === 0, 'the saved looks are untouched, and the screen is back to saved');
  check(shared.workflowStops(shared.normalizeWorkflow(kept), { looks: lib.looks, workflows: lib.workflows }).length === 0, 'what was saved passes the shared check');

  // ---- A change left unsaved survives a reload ----
  await openStep('voice');
  await chip('Light clean').click();
  await page.reload();
  await page.locator('.ve-t1').waitFor();
  check(await page.locator('.ve-wfhead .ve-pill').textContent() === 'Unsaved changes' && (await say('voice')).endsWith('Give the voice a light clean.'), 'an unsaved change is still there after a reload');
  await save.click();
  await page.waitForFunction(() => document.querySelector('.ve-toast.is-on')?.textContent.includes('saved.'));

  // ---- New, rename, duplicate, delete with Undo ----
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-t1')?.textContent === 'New workflow');
  check(await page.locator('.ve-wfi').count() === 4 && (await library()).workflows.length === 4 && (await page.locator('.ve-wfi').nth(3).innerText()).includes('Not used yet'), '"New workflow" adds one, saved at once');
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Workflow name').fill('Reels 9:16');
  await page.keyboard.press('Enter');
  check((await page.locator('.ve-wfstops').innerText()).includes('Another workflow is already called “Reels 9:16”.'), 'a name another workflow has is caught');
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Workflow name').fill('');
  await page.keyboard.press('Enter');
  check((await page.locator('.ve-wfstops').innerText()).includes('Give this workflow a name.'), 'and so is no name');
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Workflow name').fill('Something else');
  await page.keyboard.press('Escape');
  check(await page.locator('.ve-t1').textContent() === 'No name yet', 'Escape leaves the name as it was');
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Workflow name').fill('Podcast clips');
  await page.keyboard.press('Enter');
  check(await page.locator('h1.ve-t1').textContent() === 'Podcast clips' && await page.locator('.ve-wfstops').count() === 0, 'Rename changes the name');
  await save.click();
  await page.waitForFunction(() => document.querySelector('.ve-toast.is-on')?.textContent === '“Podcast clips” saved. New videos will use it.');
  const podcast = (await library()).workflows.find(w => w.name === 'Podcast clips');
  check(!!podcast, 'and Save keeps it');
  await shot('47-workflows-new');

  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-t1')?.textContent === 'Podcast clips copy');
  lib = await library();
  check(lib.workflows.length === 5 && lib.workflows[4].name === 'Podcast clips copy' && JSON.stringify(lib.workflows[4].steps) === JSON.stringify(lib.workflows[3].steps), 'Duplicate makes a copy next to it, with the same steps');
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ve-wfi').length === 4);
  check((await toast()).startsWith('“Podcast clips copy” removed') && (await library()).workflows.length === 4, 'Delete removes it at once and offers Undo');
  await page.locator('.ve-toast.is-on button', { hasText: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ve-wfi').length === 5 && document.querySelector('.ve-t1')?.textContent === 'Podcast clips copy');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('bmv:mock:library')).workflows.length === 5);
  check(true, 'Undo brings it back, in the library too');
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ve-wfi').length === 4);
  await quiet();

  // ---- Home's chooser and the editor's chip read the same library ----
  await page.locator('.ve-nav button', { hasText: 'Home' }).click();
  await page.getByRole('radio', { name: /Podcast clips/ }).waitFor({ timeout: 6000 }).catch(async e => { await page.screenshot({ path: '/private/tmp/claude-501/s/765462571125/scratchpad/dbg.png' }); console.log('DEBUG', location, await page.evaluate(() => [location.href, [...document.querySelectorAll('[role=radio]')].map(r => r.textContent)])); throw e; });
  check(await page.getByRole('radio').count() === 4 && (await page.getByRole('radio', { name: /LinkedIn talking head/ }).innerText()).includes('Brand look · Bold pop · No music'), 'Home’s chooser shows the new workflow, and the saved choices of the old one');
  await shot('48-home-with-new-workflow');
  await page.locator('input[type=file]').setInputFiles({ name: 'episode-12.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a real video') });
  await page.getByRole('radio', { name: /Podcast clips/ }).click();
  await page.getByRole('button', { name: 'Edit it with Podcast clips' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ve-vid').length === 2 && [...document.querySelectorAll('.ve-vid .ve-pill')].every(p => p.textContent === 'Needs you'), null, { timeout: 30000 });
  await page.locator('.ve-vid').first().click();
  await page.locator('.ve-crumb .ve-pill', { hasText: 'Podcast clips' }).waitFor();
  check(true, 'a video made with it carries its name in the editor');
  await page.locator('.ve-nav button', { hasText: 'Workflows' }).click();
  await page.reload();
  await page.locator('.ve-t1').waitFor();
  check((await page.locator('.ve-wfi', { hasText: 'Podcast clips' }).innerText()).includes('Used on 1 video'), 'and the workflow now says it is used on 1 video');
  check(!BANNED.test(await page.locator('.ve-app').innerText()), 'no forbidden words or exclamation marks on the Workflows screen');

  // ---- 1280 x 800 ----
  check(await noSideScroll(), 'the builder fits 1440 wide');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await noSideScroll(), 'the builder fits 1280x800 with nothing pushed out');
  await shot('49-workflows-1280');
  await openStep('colour');
  await page.waitForTimeout(300);
  check(await noSideScroll(), 'Colour’s look cards fit 1280 wide');
  await shot('50-workflows-colour-1280');
  await openStep('repurpose');
  await shot('51-workflows-repurpose-1280');

  check(problems.length === 0, `no console errors${problems.length ? ': ' + problems.join(' | ') : ''}`);
  await browser.close();
}
