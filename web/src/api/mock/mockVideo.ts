import { ArrayBufferTarget, Muxer } from 'webm-muxer';
import { MOCK_FILES, MOCK_THUMBS, SAMPLE, sampleWaveform } from './sampleProject';
import { SCENE_SVG } from './scene';

const W = 640, H = 360, FPS = 15;
const CACHE = `bmv-mock-media-${FPS}-${SAMPLE.duration}`;

function loadScene(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The mock scene did not load'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(SCENE_SVG);
  });
}

/** One frame of the mock video: the drawn room, a mouth that moves while a word is spoken, and a clock. */
function drawFrame(ctx: CanvasRenderingContext2D, scene: HTMLImageElement, t: number): void {
  ctx.drawImage(scene, 0, 0, W, H);
  const speaking = SAMPLE.words.some(w => t >= w.start && t < w.end);
  if (speaking && Math.floor(t * 7) % 2 === 0) {
    ctx.fillStyle = '#8E3B36';
    ctx.beginPath(); ctx.ellipse(320, 213, 11, 8, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = 'rgba(20,20,19,.82)';
  ctx.beginPath(); ctx.roundRect(16, 16, 92, 30, 15); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '600 16px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const s = Math.floor(t);
  ctx.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`, 30, 32);
  ctx.fillStyle = '#F5B800';
  ctx.fillRect(0, H - 4, (t / SAMPLE.duration) * W, 4);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No picture made'))), type, quality));
}

async function encodeVideo(ctx: CanvasRenderingContext2D, scene: HTMLImageElement, onProgress: (f: number) => void): Promise<Blob> {
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'V_VP8', width: W, height: H, frameRate: FPS } });
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: e => { failure = e; },
  });
  encoder.configure({ codec: 'vp8', width: W, height: H, bitrate: 500_000, framerate: FPS });
  const frames = Math.floor(SAMPLE.duration * FPS);
  for (let i = 0; i < frames; i++) {
    if (failure) throw failure;
    drawFrame(ctx, scene, i / FPS);
    const frame = new VideoFrame(ctx.canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    encoder.encode(frame, { keyFrame: i % FPS === 0 });
    frame.close();
    if (encoder.encodeQueueSize > 8 || i % 30 === 0) {
      onProgress(i / frames);
      await new Promise(r => setTimeout(r, 0));
      while (encoder.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 4));
    }
  }
  await encoder.flush();
  encoder.close();
  muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/webm' });
}

async function makeThumbs(ctx: CanvasRenderingContext2D, scene: HTMLImageElement): Promise<Blob> {
  const { every, cols, w, h } = MOCK_THUMBS;
  const count = Math.ceil(SAMPLE.duration / every);
  const sprite = document.createElement('canvas');
  sprite.width = cols * w; sprite.height = Math.ceil(count / cols) * h;
  const sctx = sprite.getContext('2d')!;
  for (let i = 0; i < count; i++) {
    drawFrame(ctx, scene, i * every);
    sctx.drawImage(ctx.canvas, (i % cols) * w, Math.floor(i / cols) * h, w, h);
  }
  return canvasBlob(sprite, 'image/jpeg', 0.8);
}

async function makeAll(onProgress: (f: number) => void): Promise<Record<string, Blob>> {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const scene = await loadScene();
  const proxy = await encodeVideo(ctx, scene, onProgress);
  const thumbs = await makeThumbs(ctx, scene);
  drawFrame(ctx, scene, 3);
  const poster = await canvasBlob(canvas, 'image/jpeg', 0.8);
  const waveform = new Blob([JSON.stringify(sampleWaveform())], { type: 'application/json' });
  return { [MOCK_FILES.proxy]: proxy, [MOCK_FILES.thumbs]: thumbs, [MOCK_FILES.poster]: poster, [MOCK_FILES.waveform]: waveform };
}

const urls = new Map<string, string>();
let ready: Promise<void> | null = null;

async function load(onProgress: (f: number) => void): Promise<void> {
  const cache = await caches.open(CACHE);
  const paths = Object.values(MOCK_FILES);
  const hits = await Promise.all(paths.map(p => cache.match('/' + p)));
  let blobs: Record<string, Blob>;
  if (hits.every(Boolean)) {
    blobs = Object.fromEntries(await Promise.all(paths.map(async (p, i) => [p, await hits[i]!.blob()] as const)));
  } else {
    blobs = await makeAll(onProgress);
    await Promise.all(Object.entries(blobs).map(([p, b]) => cache.put('/' + p, new Response(b, { headers: { 'content-type': b.type } }))));
  }
  for (const [p, b] of Object.entries(blobs)) urls.set(p, URL.createObjectURL(b));
  onProgress(1);
}

/** Makes the mock video in the browser (once; kept in the browser's cache), so no video file lives in git. */
export function mockMediaReady(onProgress: (f: number) => void = () => {}): Promise<void> {
  ready ??= load(onProgress);
  return ready;
}

export const mockMediaUrl = (path: string): string => urls.get(path) ?? '';
