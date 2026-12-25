import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_MEDIA, removeTestMedia, useTestMedia } from './helpers';

/** Small things found on real footage: timeline pictures that came out black, a sound too quiet to see, and a web app that needed a restart. */
useTestMedia();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let derive: typeof import('../src/media/derive');
let ff: typeof import('../src/media/ffmpeg');
let probe: typeof import('../src/media/probe');
const at = (name: string) => path.join(TEST_MEDIA, name);

beforeAll(async () => {
  fs.mkdirSync(TEST_MEDIA, { recursive: true });
  derive = await import('../src/media/derive');
  ff = await import('../src/media/ffmpeg');
  probe = await import('../src/media/probe');
});
afterAll(removeTestMedia);

/** The average brightness (0..255) of every tile of a timeline sprite that the video's length asks for. */
async function tileBrightness(sprite: string, t: import('../src/media/derive').Thumbs, duration: number): Promise<number[]> {
  const parts: Buffer[] = [];
  await ff.ffmpeg(['-i', sprite, '-vf', 'format=gray', '-f', 'rawvideo', 'pipe:1'], { onData: c => parts.push(c) });
  const grey = Buffer.concat(parts), width = t.thumbW * t.thumbCols;
  return Array.from({ length: Math.ceil(duration / t.thumbEvery) }, (_, i) => {
    const x0 = (i % t.thumbCols) * t.thumbW, y0 = Math.floor(i / t.thumbCols) * t.thumbH;
    let sum = 0;
    for (let y = y0; y < y0 + t.thumbH; y++) for (let x = x0; x < x0 + t.thumbW; x++) sum += grey[y * width + x]!;
    return sum / (t.thumbW * t.thumbH);
  });
}

async function thumbsOf(source: string, name: string): Promise<number[]> {
  const { info, hdr, matrix } = await probe.probeSource(source);
  await derive.makeProxy(source, at(`${name}-proxy.mp4`), info, () => {}, hdr, matrix);
  info.duration = (await probe.probe(at(`${name}-proxy.mp4`))).duration;
  const t = await derive.makeThumbs(at(`${name}-proxy.mp4`), at(`${name}-thumbs.jpg`), at(`${name}-poster.jpg`), info);
  return tileBrightness(at(`${name}-thumbs.jpg`), t, info.duration);
}

describe('pictures for the timeline', () => {
  it('fills every tile, also when the video ends part way through its last second', async () => {
    // A bright picture, 12.3 seconds: thirteen tiles are asked for, and the frames run out before the last ones.
    await ff.ffmpeg(['-f', 'lavfi', '-i', 'color=0xC8C8C8:s=320x180:r=30', '-t', '12.3', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', at('bright.mp4')]);
    const tiles = await thumbsOf(at('bright.mp4'), 'bright');
    expect(tiles.length).toBe(13);
    for (const b of tiles) expect(b).toBeGreaterThan(150);
  });

  const real = path.join(repo, 'media', 'hardening', 'src', 'obama-vfr-mono.mp4');
  it.skipIf(!fs.existsSync(real))('fills every tile of the real clip that showed it (uneven frame rate, 45.012 s)', async () => {
    const tiles = await thumbsOf(real, 'obama');
    expect(tiles.length).toBe(46);
    // The last two were black (0) before; every tile of this clip is a lit room.
    for (const b of tiles) expect(b).toBeGreaterThan(60);
    expect(Math.abs(tiles[45]! - tiles[43]!)).toBeLessThan(15);
  });
});

describe('the drawn sound', () => {
  it('draws a quiet recording as tall as a loud one, and keeps its true level beside it', async () => {
    // The same sound at full level and 34 dB quieter (a phone held far from the speaker).
    const tone = "aevalsrc='0.9*sin(440*2*PI*t)*(0.2+0.8*lt(mod(t,1),0.5))':s=48000:d=4";
    await ff.ffmpeg(['-f', 'lavfi', '-i', tone, '-c:a', 'pcm_s16le', at('loud.wav')]);
    await ff.ffmpeg(['-f', 'lavfi', '-i', tone, '-af', 'volume=0.02', '-c:a', 'pcm_s16le', at('quiet.wav')]);
    const loud = await derive.makeWaveform(at('loud.wav'), at('loud.json'), true);
    const quiet = await derive.makeWaveform(at('quiet.wav'), at('quiet.json'), true);
    expect(JSON.parse(fs.readFileSync(at('quiet.json'), 'utf8'))).toEqual(quiet);
    expect(quiet.perSecond).toBe(50);
    expect(Math.max(...quiet.peaks)).toBe(1);
    expect(Math.max(...loud.peaks)).toBe(1);
    expect(quiet.peak).toBeGreaterThan(0.016); expect(quiet.peak).toBeLessThan(0.02);
    expect(loud.peak).toBeGreaterThan(0.85);
    // Same shape: the quiet half of each second is a fifth as tall in both.
    expect(quiet.peaks.length).toBe(loud.peaks.length);
    const apart = quiet.peaks.map((v, i) => Math.abs(v - loud.peaks[i]!));
    expect(Math.max(...apart)).toBeLessThan(0.03);
    expect(quiet.peaks[40]!).toBeGreaterThan(0.15); expect(quiet.peaks[40]!).toBeLessThan(0.25);
  });

  it('leaves silence flat', async () => {
    await ff.ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1', '-c:a', 'pcm_s16le', at('silent.wav')]);
    const wave = await derive.makeWaveform(at('silent.wav'), at('silent.json'), true);
    expect(Math.max(...wave.peaks)).toBe(0);
    expect(wave.peak).toBe(0);
  });
});

describe('the built web app', () => {
  let app: FastifyInstance, base: string, dist: string;
  const get = (url: string) => fetch(base + url);

  beforeAll(async () => {
    const { config } = await import('../src/config');
    dist = path.join(TEST_MEDIA, 'web-dist');
    (config as { webDist: string }).webDist = dist;
    const { buildApp } = await import('../src/app');
    app = await buildApp();
    base = await app.listen({ host: '127.0.0.1', port: 0 });
  });
  afterAll(() => app.close());

  it('says so when it is not built, then serves a build made while the server runs, and the next one, without a restart', async () => {
    const none = await get('/');
    expect(none.status).toBe(404);
    expect(await none.text()).toContain('not built yet');

    fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><script type="module" src="/assets/index-AAAA1111.js"></script>');
    fs.writeFileSync(path.join(dist, 'assets', 'index-AAAA1111.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dist, 'assets', 'index-AAAA1111.css'), 'body{color:red}');
    fs.writeFileSync(path.join(dist, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

    const page = await get('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('cache-control')).toBe('no-store');
    const js = await get('/assets/index-AAAA1111.js');
    expect(js.headers.get('content-type')).toContain('text/javascript');
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await js.text()).toBe('console.log(1)');
    expect((await get('/assets/index-AAAA1111.css')).headers.get('content-type')).toContain('text/css');
    const icon = await get('/favicon.svg');
    expect(icon.headers.get('content-type')).toBe('image/svg+xml');
    expect(icon.headers.get('cache-control')).toBe('no-cache');

    // A new build: new names. The new file is a script at once, and the page names it.
    fs.rmSync(path.join(dist, 'assets', 'index-AAAA1111.js'));
    fs.writeFileSync(path.join(dist, 'assets', 'index-BBBB2222.js'), 'console.log(2)');
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><script type="module" src="/assets/index-BBBB2222.js"></script>');
    const next = await get('/assets/index-BBBB2222.js');
    expect(next.status).toBe(200);
    expect(next.headers.get('content-type')).toContain('text/javascript');
    expect(await next.text()).toBe('console.log(2)');
    expect(await (await get('/')).text()).toContain('index-BBBB2222.js');
    // The old build's script is gone, and is not answered with the page (a browser would try to run it).
    const old = await get('/assets/index-AAAA1111.js');
    expect(old.status).toBe(404);
    expect(old.headers.get('content-type')).toContain('text/plain');
  });

  it('gives the page for an address inside the app, and nothing from outside the build', async () => {
    const deep = await get('/some/page');
    expect(deep.status).toBe(200);
    expect(deep.headers.get('content-type')).toContain('text/html');
    fs.writeFileSync(path.join(TEST_MEDIA, 'secret.txt'), 'no');
    const out = await get('/..%2Fsecret.txt');
    expect(await out.text()).not.toBe('no');
    expect((await get('/api/nothing')).status).toBe(404);
    expect((await (await get('/api/nothing')).json() as { error: string }).error).toBe('Nothing lives at this address.');
    const head = await fetch(`${base}/favicon.svg`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('image/svg+xml');
  });
});
