// Voice, Music and Sound effects: every interaction, and how far the music slips from the video. Called from run.mjs.
import { join } from 'node:path';

const doc = page => page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('bmv:mock:projects') ?? '[]');
  const unsaved = Object.keys(localStorage).filter(k => k.startsWith('bmv:unsaved:')).map(k => JSON.parse(localStorage.getItem(k)));
  return unsaved[0] ?? list[0];
});
const audio = page => page.evaluate(() => window.__bmvAudio.state());
const step = async (page, name) => {
  await page.locator(`.ve-step[data-step="${name}"]`).click();
  await page.locator(`.ve-step.is-sel[data-step="${name}"]`).waitFor();
};
const toast = page => page.locator('.ve-toast.is-on').textContent();
const undo = page => page.locator('.ve-toast.is-on button', { hasText: 'Undo' }).click();
/** Sets a slider the way a drag would: the value, then the event React listens to. */
const slide = (locator, value) => locator.evaluate((el, v) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v));
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, value);
const noPageScroll = page => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);
const BANNED = /seamless|powerful|unlock|supercharge|revolutionary|magic|prompt|token|\bmodel\b|\bAPI\b|AI-powered|!/i;

export async function sound(name, engine, { base, shots, check, shared }) {
  console.log(`\n${name}: voice, music, sound effects`);
  // Chromium needs telling that sound may start without a click; the checks click first anyway, as a person would.
  const browser = await engine.launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', e => problems.push(String(e)));
  const shot = file => page.screenshot({ path: join(shots, `${name}-${file}.png`) });
  const outOf = (d, t) => shared.sourceToOut(t, d.cuts, d.media.duration);
  const videoTime = () => page.evaluate(() => document.querySelector('video').currentTime);
  const seekOut = async (d, tOut) => {
    const t = shared.outToSource(tOut, d.cuts, d.media.duration);
    const box = await page.locator('.ve-ruler').boundingBox();
    await page.mouse.click(box.x + (t / d.media.duration) * box.width, box.y + 10);
  };
  const play = () => page.locator('.ve-play').click();
  const playing = () => page.evaluate(() => !document.querySelector('video').paused);

  await page.goto(base);
  await page.getByRole('button', { name: 'Try the sample video' }).click();
  await page.waitForFunction(() => document.querySelector('.ve-vid .ve-pill')?.textContent === 'Needs you', null, { timeout: 90000 });
  await page.locator('.ve-vid').first().click();
  await page.locator('.ve-script .ve-w').first().waitFor();
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);

  // `ONLY_DRIFT=1` skips straight to the measurement at the end.
  if (!process.env.ONLY_DRIFT) await (async () => {
  // ---- Voice ----
  await step(page, 'voice');
  check(await page.locator('.ve-bh .ve-h').textContent() === 'Voice as recorded' && await page.locator('.ve-who', { hasText: 'Coming' }).count() === 0, 'Voice opens its real bench, as recorded');
  check(await page.getByRole('button', { name: 'Cleaned', exact: true }).isDisabled(), 'with Clean voice off there is nothing to compare');
  await shot('30-voice-off');
  await page.getByRole('switch', { name: 'Clean voice' }).click();
  check((await doc(page)).voice.clean === true && await page.locator('.ve-bh .ve-h').textContent() === 'Voice cleaned', 'the Clean voice switch is kept in the document');
  check(await page.locator('.ve-step[data-step=voice] i').textContent() === 'Cleaned', 'the rail says Cleaned');
  await play();
  await page.waitForFunction(() => window.__bmvAudio.state().voice === 'cleaned', null, { timeout: 5000 });
  check((await audio(page)).context === 'running', 'pressing Play wakes the sound and puts the clean-up chain on the video’s own sound');
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  await page.waitForFunction(() => window.__bmvAudio.state().voice === 'original');
  await page.getByRole('button', { name: 'Cleaned', exact: true }).click();
  await page.waitForFunction(() => window.__bmvAudio.state().voice === 'cleaned');
  check(true, '"Listen to" switches between the original and the cleaned sound while it plays');
  await play();
  await shot('31-voice-cleaned');

  // The chain itself, measured: a 40 Hz rumble and a 3.5 kHz tone go in, and come out lower and higher than a 1 kHz tone does.
  const chain = await page.evaluate(async () => {
    const { buildVoiceChain } = await import('/src/audio/voice.ts');
    const level = async (freq, clean) => {
      const ctx = new OfflineAudioContext(1, 48000, 48000);
      const osc = ctx.createOscillator();
      osc.frequency.value = freq;
      const quiet = ctx.createGain();
      quiet.gain.value = 0.05;
      osc.connect(quiet);
      buildVoiceChain(ctx, quiet, ctx.destination, clean);
      osc.start();
      const data = (await ctx.startRendering()).getChannelData(0);
      let sum = 0;
      for (let i = 24000; i < 48000; i++) sum += data[i] * data[i];
      return Math.sqrt(sum / 24000);
    };
    const out = {};
    for (const f of [40, 1000, 3500]) out[f] = (await level(f, true)) / (await level(f, false));
    return out;
  });
  check(chain[40] < 0.5 * chain[1000] && chain[3500] > 1.2 * chain[1000], `the clean-up really changes the sound: rumble at ${chain[40].toFixed(2)}x, voice at ${chain[1000].toFixed(2)}x, presence at ${chain[3500].toFixed(2)}x`);

  await page.getByRole('switch', { name: 'Clean voice' }).click();
  check((await doc(page)).voice.clean === false && (await toast(page)).startsWith('Voice as recorded'), 'switching it off says so');
  await undo(page);
  check((await doc(page)).voice.clean === true, 'Undo puts Clean voice back on');

  // ---- Music: nothing yet ----
  await step(page, 'music');
  check(await page.locator('.ve-bh .ve-h').textContent() === 'No music', 'Music opens its real bench with no music');
  check(await page.locator('.ve-tr--m, .ve-tr.ve-h28').locator('.ve-tr-note').textContent() === 'No music yet', 'the Music track says there is none yet');
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await shot('32-music-empty');
  await page.getByRole('button', { name: /Warm, light/ }).click({ force: true });
  check((await toast(page)).includes('needs a music key') && await page.locator('.ve-keytag').count() === 3, 'the three music styles say they need a key');
  check(!(await doc(page)).audio.length, 'and choosing one changes nothing');
  await shot('33-music-needs-key');

  // A file that is not audio.
  await page.locator('input[aria-label="Your music file"]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await page.waitForFunction(() => document.querySelector('.ve-toast.is-on')?.textContent.includes('not an audio file'));
  await page.locator('input[aria-label="Your music file"]').setInputFiles({ name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('this is not sound at all') });
  await page.waitForFunction(() => document.querySelector('.ve-toast.is-on')?.textContent.includes('could not be read as audio'));
  check(!(await doc(page)).audio.length, 'a file that is not audio is refused in plain words');

  // ---- Music: your own track ----
  await page.getByRole('button', { name: 'Try a sample tune' }).click();
  await page.locator('.ve-aclip').waitFor({ timeout: 8000 }).catch(async e => { console.log('DEBUG', await page.locator('.ve-toast').textContent(), problems); throw e; });
  let d = await doc(page);
  let music = d.audio.find(c => c.kind === 'music');
  const out = shared.projectDurations(d).out;
  check(music && music.file.startsWith('local:') && Math.abs(music.duration - 16) < 0.1 && music.startOut === 0 && Math.abs(music.endOut - 16) < 0.1 && music.duck === true, 'a picked track becomes the music: kept in this browser, from the start, lowered under speech');
  check(await page.evaluate(ref => new Promise(resolve => { const r = indexedDB.open('bmv-audio'); r.onsuccess = () => { const g = r.result.transaction('files').objectStore('files').get(ref.slice(6)); g.onsuccess = () => resolve(g.result?.bytes?.byteLength > 1000); }; }), music.file), 'the file itself is in the browser store, behind the audio store');
  check(await page.locator('.ve-bh .ve-h').textContent() === 'Music: Sample tune' && await page.locator('.ve-step[data-step=music] i').textContent() === 'Sample tune', 'the bench and the rail name the track');
  const painted = () => page.locator('.ve-wave').evaluate(c => { const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 200) n++; return n; });
  await page.waitForFunction(() => { const c = document.querySelector('.ve-wave'); return c && c.width > 100; });
  check(await painted() > 400, 'the clip shows the track’s real waveform');
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await shot('34-music-own-track');

  // Lower under speech, heard: the level follows the words while it plays.
  const env = shared.duckEnvelope(shared.speechRegionsOut(d));
  const regions = shared.speechRegionsOut(d);
  const speechAt = (regions[0].start + regions[0].end) / 2;
  await seekOut(d, 0.05);
  await play();
  await page.waitForFunction(() => window.__bmvAudio.state().musicVoices === 1 && window.__bmvAudio.state().context === 'running', null, { timeout: 6000 });
  check(true, 'pressing Play starts the music, one source');
  const followsEnvelope = async label => {
    const pairs = [];
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(150);
      const [t, s] = await Promise.all([videoTime(), audio(page)]);
      pairs.push([shared.envelopeAt(env, outOf(d, t)), s.duck, outOf(d, t)]);
    }
    const worst = Math.max(...pairs.map(([want, got]) => Math.abs(want - got)));
    // Read a moment apart, so a level in the middle of a 150 ms ramp may differ; flat stretches must agree.
    const flat = pairs.filter(([want]) => want === 1 || want === shared.DUCK.low);
    check(flat.length >= 6 && flat.every(([want, got]) => Math.abs(want - got) < 0.2) && pairs.some(([want]) => want === shared.DUCK.low), `${label} (worst gap ${worst.toFixed(2)})`);
  };
  await followsEnvelope('while it plays, the music is full before the first word and down to a quarter under speech');
  await page.getByRole('switch', { name: 'Lower under speech' }).click();
  // A click on the ruler pauses, as scrubbing does; Play carries on from there.
  await seekOut(d, speechAt - 0.4);
  await play();
  await page.waitForTimeout(500);
  check(await playing() && (await audio(page)).duck === 1 && (await doc(page)).audio[0].duck === false, 'with "Lower under speech" off the music stays up under words');
  await undo(page);
  await page.waitForTimeout(400);
  check((await audio(page)).duck < 0.5, 'Undo lowers it again, while playing');

  // Seeking and pausing never stack sources.
  const before = await audio(page);
  for (const key of ['l', 'l', 'j', 'l', 'j']) { await page.keyboard.press(key); await page.waitForTimeout(260); check(await playing() && (await audio(page)).musicVoices <= 1, `after a jump of 5s while playing (${key}) one music source at most`); }
  for (let i = 0; i < 6; i++) { await play(); await page.waitForTimeout(120); }
  check(await playing(), 'still playing after six quick presses');
  await page.waitForTimeout(400);
  const after = await audio(page);
  check(after.musicVoices === 1, `play, pause and seeks leave one source sounding (${after.musicStarts - before.musicStarts} starts for 5 jumps and 3 restarts)`);
  await play();
  await page.waitForTimeout(200);
  check((await audio(page)).musicVoices === 0 && (await audio(page)).running === false, 'pausing stops the music');

  // Volume and fades: sliders, one step of history each.
  await slide(page.getByLabel('Volume', { exact: true }), 0.3);
  await slide(page.getByLabel('Volume', { exact: true }), 0.8);
  await slide(page.getByLabel('Fade in'), 2);
  await slide(page.getByLabel('Fade out'), 3);
  music = (await doc(page)).audio[0];
  check(music.volume === 0.8 && music.fadeIn === 2 && music.fadeOut === 3, 'volume, fade in and fade out are kept on the clip');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  music = (await doc(page)).audio[0];
  check(music.volume === 0.5 && music.fadeIn === 0.5 && music.fadeOut === 1.5, 'each slider is one step of Undo, however far it was dragged');
  await slide(page.getByLabel('Fade in'), 2);
  await seekOut(d, 1);
  await play();
  await page.waitForTimeout(350);
  const fading = await audio(page);
  const tFade = outOf(d, await videoTime());
  check(fading.fade > 0.3 && fading.fade < 1 && Math.abs(fading.fade - tFade / 2) < 0.25, `the fade in is heard: ${fading.fade.toFixed(2)} of full at ${tFade.toFixed(2)}s into a 2s fade`);
  await play();

  // Loop to the end of the video.
  await page.getByRole('switch', { name: 'Play to the end of the video' }).click();
  music = (await doc(page)).audio[0];
  check(music.loop === true && Math.abs(music.endOut - out) < 0.01, 'the track can start again and play to the end of the video');
  const trackBox = await page.locator('.ve-tr--m').boundingBox();
  let clipBox = await page.locator('.ve-aclip').boundingBox();
  check(Math.abs(clipBox.x + clipBox.width - (trackBox.x + trackBox.width)) < 4, 'and the clip then reaches the end of the timeline');
  await seekOut(d, 20);
  await play();
  await page.waitForFunction(() => window.__bmvAudio.state().musicVoices === 1, null, { timeout: 5000 });
  check(true, 'past the end of the file the looped track is still sounding');
  await play();
  await page.waitForTimeout(250);
  await shot('35-music-looped');
  await page.getByRole('switch', { name: 'Play to the end of the video' }).click();
  music = (await doc(page)).audio[0];
  check(music.loop === false && Math.abs(music.endOut - 16) < 0.1, 'switched off, it ends with its file again');

  // Drag to move, drag the ends to trim.
  const pps = trackBox.width / d.media.duration;
  clipBox = await page.locator('.ve-aclip').boundingBox();
  const y = clipBox.y + clipBox.height / 2;
  await page.getByRole('switch', { name: 'Snap' }).click();
  await page.mouse.move(clipBox.x + 200, y);
  await page.mouse.down();
  await page.mouse.move(clipBox.x + 240, y, { steps: 4 });
  await page.mouse.move(clipBox.x + 320, y, { steps: 6 });
  await shot('36-music-dragging');
  await page.mouse.up();
  music = (await doc(page)).audio[0];
  const moved = shared.sourceToOut(120 / pps, d.cuts, d.media.duration);
  check(Math.abs(music.startOut - moved) < 0.15 && Math.abs(music.endOut - music.startOut - 16) < 0.1 && /^Music now /.test(await toast(page)), `dragging the clip moves it (now from ${music.startOut.toFixed(2)}s) and says so`);
  // The toast sits over the middle of the timeline for a few seconds; wait for it to go, as a person would.
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  clipBox = await page.locator('.ve-aclip').boundingBox();
  await page.mouse.move(clipBox.x + clipBox.width - 2, y);
  await page.mouse.down();
  await page.mouse.move(clipBox.x + clipBox.width - 60, y, { steps: 6 });
  await page.mouse.up();
  const trimmedEnd = (await doc(page)).audio[0];
  check(trimmedEnd.endOut < music.endOut - 1 && trimmedEnd.startOut === music.startOut && (trimmedEnd.offset ?? 0) === 0, `dragging the right end trims the end (${music.endOut.toFixed(2)}s to ${trimmedEnd.endOut.toFixed(2)}s)`);
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await page.mouse.move(clipBox.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(clipBox.x + 50, y, { steps: 6 });
  await page.mouse.up();
  const trimmedStart = (await doc(page)).audio[0];
  check(trimmedStart.startOut > music.startOut + 0.5 && Math.abs(trimmedStart.offset - (trimmedStart.startOut - music.startOut)) < 0.01 && trimmedStart.endOut === trimmedEnd.endOut, `dragging the left end trims the start and the sound stays where it was (${trimmedStart.offset.toFixed(2)}s into the file)`);
  await undo(page);
  check((await doc(page)).audio[0].startOut === music.startOut, 'a trim can be undone');
  await page.locator('.ve-aclip').focus();
  await page.keyboard.press('ArrowLeft');
  check(Math.abs((await doc(page)).audio[0].startOut - (music.startOut - 0.5)) < 0.01, 'arrow keys nudge the clip half a second');
  await page.getByRole('switch', { name: 'Snap' }).click();

  // No music, and back.
  await page.getByRole('button', { name: 'No music', exact: true }).click();
  check(!(await doc(page)).audio.length && await page.locator('.ve-bh .ve-h').textContent() === 'No music', '"No music" takes the track off');
  await undo(page);
  check((await doc(page)).audio.length === 1, 'and Undo puts it back');

  // ---- Sound effects ----
  d = await doc(page);
  await seekOut(d, 12);
  await page.waitForTimeout(100);
  const at = outOf(d, await videoTime());
  await page.getByRole('button', { name: 'Tick', exact: true }).click();
  d = await doc(page);
  let effects = d.audio.filter(c => c.kind === 'sfx');
  check(effects.length === 1 && effects[0].sfx === 'tick' && Math.abs(effects[0].startOut - at) < 0.05 && /^Tick at 0:12/.test(await toast(page)), 'a sound effect is put at the playhead');
  check(await page.locator('.ve-sclip').count() === 1 && await page.locator('[data-sfx-row=tick]').count() === 1, 'it shows on the Sound effects track and in the bench');
  await page.getByRole('button', { name: 'Add where it fits' }).click();
  d = await doc(page);
  effects = d.audio.filter(c => c.kind === 'sfx').sort((a, b) => a.startOut - b.startOut);
  check(effects.length === 3 && effects[0].sfx === 'whoosh' && effects[0].startOut === 3 && effects[1].sfx === 'soft-pop' && effects[1].startOut === 4 && (await toast(page)).startsWith('2 sound effects added'), '"Add where it fits" puts a whoosh as the intro ends and a soft pop as the name title comes on');
  check((await page.locator('[data-sfx-row=whoosh] small').textContent()) === 'Sound effect at 0:03, as the intro ends' && /^Sound effect at 0:12, (on “|in a pause)/.test(await page.locator('[data-sfx-row=tick] small').textContent()), 'each row says when it sounds and what it lands on');
  await page.getByRole('button', { name: 'Add where it fits' }).click();
  check((await doc(page)).audio.length === 4 && (await toast(page)).includes('already'), 'pressed again it adds nothing twice');
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  await shot('37-music-and-effects');

  // They sound once, in step with the video.
  const firedBefore = (await audio(page)).sfxStarts;
  await seekOut(d, 2.4);
  await play();
  await page.waitForFunction(n => window.__bmvAudio.state().sfxStarts >= 1 + n, firedBefore, { timeout: 5000 });
  await page.waitForFunction(end => document.querySelector('video').currentTime > end, shared.outToSource(5.2, d.cuts, d.media.duration), { timeout: 9000 });
  await play();
  check((await audio(page)).sfxStarts - firedBefore === 2, 'playing across two sound effects starts each exactly once');

  // Drag, volume, delete, undo.
  await page.waitForFunction(() => !document.querySelector('.ve-toast.is-on'), null, { timeout: 9000 });
  const marker = page.locator('.ve-sclip[data-sfx=tick]');
  let box = await marker.boundingBox();
  await page.mouse.move(box.x + 6, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 10, { steps: 4 });
  await page.mouse.move(box.x + 96, box.y + 10, { steps: 6 });
  await page.mouse.up();
  const tick = (await doc(page)).audio.find(c => c.sfx === 'tick');
  check(tick.startOut > at + 1 && Math.abs(tick.endOut - tick.startOut - shared.SFX.tick.duration) < 0.002 && /^Tick now at /.test(await toast(page)), `dragging a sound effect moves it (to ${tick.startOut.toFixed(2)}s) and keeps its length`);
  await slide(page.getByLabel('Tick volume'), 0.35);
  check((await doc(page)).audio.find(c => c.sfx === 'tick').volume === 0.35, 'each sound effect has its own volume');
  await marker.focus();
  await page.keyboard.press('Delete');
  check((await doc(page)).audio.filter(c => c.kind === 'sfx').length === 2 && (await toast(page)).startsWith('Tick removed'), 'Delete removes the chosen sound effect');
  await undo(page);
  check((await doc(page)).audio.filter(c => c.kind === 'sfx').length === 3, 'and Undo brings it back');
  await page.getByRole('button', { name: /^Remove Whoosh/ }).click();
  check(!(await doc(page)).audio.some(c => c.sfx === 'whoosh'), 'the bench’s own remove button works too');
  await undo(page);
  check(!BANNED.test(await page.locator('.ve-app').innerText()), 'no forbidden words or exclamation marks on the Music bench');

  // It all survives a save and a reload, and the file comes back from the browser store.
  await page.waitForFunction(() => document.querySelector('.ve-save')?.textContent === 'Saved', null, { timeout: 8000 });
  await page.reload();
  await page.locator('.ve-aclip').waitFor();
  await page.waitForFunction(() => { const c = document.querySelector('.ve-wave'); return c && c.width > 100; });
  await page.waitForTimeout(300);
  check(await painted() > 300 && (await doc(page)).audio.length === 4 && (await doc(page)).voice.clean === true, 'after a reload the music, its waveform, the sound effects and the clean voice are all still there');

  // ---- 1280 x 800 ----
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await noPageScroll(page) && await page.evaluate(() => [...document.querySelectorAll('.ve-bb .ve-opt')].every(r => r.scrollWidth <= r.clientWidth + 1)), 'Music fits 1280x800, nothing pushed out of its row');
  await shot('38-music-1280');
  await step(page, 'voice');
  check(await noPageScroll(page), 'Voice fits 1280x800');
  await shot('39-voice-1280');
  await page.setViewportSize({ width: 1440, height: 900 });

  })();

  // ---- How far the music slips from the video over a minute, with cuts ----
  await step(page, 'cut');
  await page.getByRole('button', { name: 'Remove fillers' }).click();
  await page.getByRole('button', { name: 'Remove silences' }).click();
  await step(page, 'music');
  // A track whose samples rise steadily: the value coming out of the source says where in the file the sound card is.
  const RAMP = 60, rate = 16000;
  const ramp = new Float32Array(RAMP * rate);
  for (let i = 0; i < ramp.length; i++) ramp[i] = i / rate / RAMP;
  await page.locator('input[aria-label="Your music file"]').setInputFiles({ name: 'ramp.wav', mimeType: 'audio/wav', buffer: Buffer.from(shared.wavBytes([ramp], rate)) });
  await page.waitForFunction(() => document.querySelector('.ve-bh .ve-h')?.textContent === 'Music: ramp');
  const d = await doc(page);
  const clip = d.audio.find(c => c.kind === 'music');
  const cuts = shared.removedRanges(d.cuts, d.media.duration).length;
  const length = shared.projectDurations(d).out;
  await seekOut(d, 0.02);
  await page.evaluate(() => {
    window.__drift = [];
    const v = document.querySelector('video');
    const tick = () => {
      window.__driftRaf = requestAnimationFrame(tick);
      if (v.paused) return;
      const s = window.__bmvAudio.tapSample();
      if (s) window.__drift.push([performance.now(), v.currentTime, s.value, v.seeking ? 1 : 0, window.__bmvAudio.state().musicStarts]);
    };
    window.__bmvAudio.tapSample();
    tick();
  });
  const startStats = await audio(page);
  let played = 0, passes = 0;
  while (played < 61) {
    await play();
    const t0 = Date.now();
    await page.waitForFunction(() => document.querySelector('.ve-play').getAttribute('aria-label') === 'Play', null, { timeout: 90000 });
    played += (Date.now() - t0) / 1000;
    passes++;
  }
  const samples = await page.evaluate(() => { cancelAnimationFrame(window.__driftRaf); return window.__drift; });
  const endStats = await audio(page);
  // Each sample: where the sound is (from its value) against where the video is. The first 150 ms of each start are the fade-in of a new source.
  const t0 = samples[0][0];
  const drifts = [];
  // While one source hands over to the next (30 ms) the tap hears both at once, so those samples say nothing.
  let lastStart = -1, prevOut = -1, lastOverlap = -1e9, startsSeen = -1;
  for (const [at, t, value, seeking, starts] of samples) {
    if (starts !== startsSeen) lastOverlap = at;
    startsSeen = starts;
    const tOut = outOf(d, t);
    if (tOut < prevOut - 0.5) lastStart = at;
    if (lastStart < 0) lastStart = at;
    prevOut = tOut;
    if (seeking || at - lastOverlap < 80 || at - lastStart < 400 || value <= 0.0005 || tOut >= Math.min(clip.endOut, length) - 0.3) continue;
    const audioOut = clip.startOut + value * RAMP - (clip.offset ?? 0);
    drifts.push([(at - t0) / 1000, (audioOut - tOut) * 1000]);
  }
  if (process.env.DRIFT_DUMP) (await import('node:fs')).writeFileSync(process.env.DRIFT_DUMP, JSON.stringify({ samples, drifts, clip, cuts: shared.removedRanges(d.cuts, d.media.duration) }));
  const abs = drifts.map(x => Math.abs(x[1])).sort((a, b) => a - b);
  const median = abs[Math.floor(abs.length / 2)], p95 = abs[Math.floor(abs.length * 0.95)], max = abs[abs.length - 1];
  const atMinute = drifts.filter(x => x[0] <= 60).slice(-30).map(x => x[1]);
  const minute = atMinute.reduce((s, v) => s + v, 0) / atMinute.length;
  console.log(`    drift over ${played.toFixed(0)}s of playback in ${passes} passes of a ${length.toFixed(1)}s cut with ${cuts} cuts skipped per pass: ${drifts.length} samples, median ${median.toFixed(1)} ms, 95% under ${p95.toFixed(1)} ms, worst ${max.toFixed(1)} ms, at the one-minute mark ${minute.toFixed(1)} ms; ${endStats.resyncs - startStats.resyncs} restarts, ${endStats.musicStarts - startStats.musicStarts} sources started`);
  check(drifts.length > 600, 'the measuring track was heard all the way through');
  check(Math.abs(minute) < 60 && p95 < 60, `after a minute of playback with cuts the music is ${minute.toFixed(1)} ms from the video (95% of the time under ${p95.toFixed(1)} ms)`);
  check((await audio(page)).musicVoices === 0, 'and no source is left sounding at the end');

  check(problems.length === 0, `no console errors${problems.length ? ': ' + problems.join(' | ') : ''}`);
  await browser.close();
}
