// Measures how fast the look is drawn on a 1080p, 30 frames-a-second video. Not part of `npm test`.
// node tests/fps.mjs <folder with test1080.mp4 and test1080.webm>
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';
const here = dirname(fileURLToPath(import.meta.url));
const folder = process.argv[2];
const server = await createServer({ root: join(here, '..'), logLevel: 'error', server: { port: 4896, strictPort: false, host: '127.0.0.1', fs: { strict: false } } });
await server.listen();
const origin = `http://127.0.0.1:${server.config.server.port}`;

async function measure(label, engine, file, launch = {}) {
  const browser = await engine.launch(launch);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('page error', String(e)));
  await page.goto(`${origin}/kit/kit.css`);
  const result = await page.evaluate(async ({ src }) => {
    const { LookRenderer } = await import('/src/look/renderer.ts');
    document.body.innerHTML = '<div style="position:relative;width:640px;height:360px"><video muted playsinline style="position:absolute;inset:0;width:100%;height:100%"></video><canvas style="position:absolute;inset:0;width:100%;height:100%"></canvas></div>';
    const video = document.querySelector('video'), canvas = document.querySelector('canvas');
    video.src = src;
    await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error('The video did not load: ' + (video.error?.message ?? ''))); });
    const run = async withLook => {
      video.currentTime = 0;
      await new Promise(r => setTimeout(r, 300));
      let renderer = null;
      const times = [];
      if (withLook) {
        renderer = new LookRenderer(canvas, video, () => {});
        if (withLook === 'direct') renderer.checked = true;
        const draw = renderer.draw.bind(renderer);
        renderer.draw = () => { const t = performance.now(); draw(); if (window.__finish) canvas.getContext('webgl').finish(); times.push(performance.now() - t); };
        renderer.set({ correction: { black: 0.03, white: 0.95, gamma: 1.08, rGain: 1.03, gGain: 1, bGain: 0.97 }, warmth: 0.25, tint: 0.03, contrast: 0.1, saturation: 0.1, fade: 0.1 }, 0.35);
      }
      let shown = 0, first = 0, last = 0, presented0 = 0, presented1 = 0;
      const onFrame = (now, meta) => { shown += 1; if (!first) { first = now; presented0 = meta.presentedFrames; } last = now; presented1 = meta.presentedFrames; if (!video.paused) video.requestVideoFrameCallback(onFrame); };
      video.requestVideoFrameCallback(onFrame);
      const d0 = renderer?.drawn ?? 0;
      await video.play();
      await new Promise(r => setTimeout(r, 6000));
      video.pause();
      const q = video.getVideoPlaybackQuality?.();
      const out = {
        size: `${video.videoWidth}x${video.videoHeight}`, callbacksPerSecond: +((shown - 1) / ((last - first) / 1000)).toFixed(1), presentedPerSecond: +((presented1 - presented0) / ((last - first) / 1000)).toFixed(1),
        dropped: q ? q.droppedVideoFrames : null, draws: renderer ? renderer.drawn - d0 : null,
        drawMsAvg: times.length ? +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2) : null, drawMsMax: times.length ? +Math.max(...times).toFixed(2) : null,
        relayed: renderer?.relayed ?? null, gpu: (() => { const gl = document.createElement('canvas').getContext('webgl'); const e = gl?.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })(),
      };
      renderer?.stop();
      return out;
    };
    return { plain: await run(false), look: await run(true), direct: await run('direct') };
  }, { src: `/@fs${join(folder, file)}` }).catch(e => ({ error: String(e) }));
  console.log(label, JSON.stringify(result, null, 1));
  await browser.close();
}

if (process.argv[3] !== 'webkit') {
  await measure('Chromium (headless, its default software drawing)', chromium, 'test1080.webm');
  await measure('Chromium (headless, the Mac graphics chip)', chromium, 'test1080.webm', { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
}
await measure('WebKit, H.264', webkit, 'test1080.mp4');
await measure('WebKit, WebM', webkit, 'test1080.webm');
await server.close();
