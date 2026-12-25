import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS, gradePixel, resolveLook, type Graphic, type Job, type Look, type Project, type RGB } from '@bmv/shared';
import { TEST_MEDIA, removeTestMedia, useTestMedia } from './helpers';

/**
 * The finished file must match the preview: the look to the number, the graphics where and when they are on,
 * and nothing the browser saves may be lost on the way through the server.
 * The clip is generated: 32 flat blocks of colour, so a sampled pixel does not depend on sharpness or on the encoder's detail.
 */
useTestMedia();

let app: FastifyInstance;
let base: string;
let mods: {
  finished: typeof import('../src/jobs/queue').finished;
  ffmpeg: typeof import('../src/media/ffmpeg').ffmpeg;
};
let project: Project;

const W = 1280, H = 720, COLS = 8, ROWS = 4;
const file = (relative: string) => path.join(TEST_MEDIA, relative);

const api = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> => {
  const res = await fetch(base + url, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  return { status: res.status, data: await res.json() as T };
};

async function upload(url: string, name: string, from: string): Promise<Response> {
  const form = new FormData();
  form.append('file', await fs.openAsBlob(from), name);
  return fetch(base + url, { method: 'POST', body: form });
}

async function exported(p: Project): Promise<Project> {
  expect((await api('PUT', `/api/projects/${p.id}`, { ...p, updatedAt: new Date().toISOString() })).status).toBe(200);
  const { data } = await api<{ job: Job }>('POST', `/api/projects/${p.id}/export`);
  expect(await mods.finished(data.job.id)).toMatchObject({ state: 'done' });
  return (await api<Project>('GET', `/api/projects/${p.id}`)).data;
}

/** One frame of a video as full-range red, green and blue bytes, read the way a browser reads BT.709 video. */
async function frameOf(relative: string, n: number, width = W, height = H): Promise<Buffer> {
  const parts: Buffer[] = [];
  await mods.ffmpeg(['-i', file(relative), '-vf', `select='eq(n,${n})',scale=${width}:${height}:flags=bicubic+accurate_rnd+full_chroma_int:in_color_matrix=bt709,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'], { onData: c => parts.push(c) });
  const frame = Buffer.concat(parts);
  expect(frame.length).toBe(width * height * 3);
  return frame;
}

/** The mean colour of a small square around a point, 0..255 each. */
function colourAt(frame: Buffer, x: number, y: number, width = W, half = 6): RGB {
  const sum: RGB = [0, 0, 0];
  let n = 0;
  for (let j = y - half; j < y + half; j++) for (let i = x - half; i < x + half; i++) {
    const at = (j * width + i) * 3;
    sum[0] += frame[at]!; sum[1] += frame[at + 1]!; sum[2] += frame[at + 2]!;
    n++;
  }
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

/** The middle of each colour block. */
const centres = Array.from({ length: COLS * ROWS }, (_, i) => ({ x: Math.round(((i % COLS) + 0.5) * (W / COLS)), y: Math.round((Math.floor(i / COLS) + 0.5) * (H / ROWS)) }));

beforeAll(async () => {
  const { buildApp } = await import('../src/app');
  mods = { ...(await import('../src/jobs/queue')), ...(await import('../src/media/ffmpeg')) };
  app = await buildApp();
  base = await app.listen({ host: '127.0.0.1', port: 0 });

  // Blocks from near black to near white, greys in the first row, colours of every kind below, a little brighter each frame.
  const clip = file('blocks.mp4');
  const col = `floor(X/${W / COLS})`, row = `floor(Y/${H / ROWS})`;
  await mods.ffmpeg([
    '-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=30,format=rgb24,geq=r='if(eq(${row},0),18+${col}*31,40+mod(${col}*67+${row}*40,190))':g='if(eq(${row},0),18+${col}*31,30+mod(${col}*29+${row}*71,200))':b='if(eq(${row},0),18+${col}*31,25+mod(${col}*113+${row}*23,205))'`,
    '-t', '8', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', clip,
  ]);
  const made = await (await upload('/api/projects', 'blocks.mp4', clip)).json() as { project: Project; job: Job };
  expect(await mods.finished(made.job.id)).toMatchObject({ state: 'done' });
  project = (await api<Project>('GET', `/api/projects/${made.project.id}`)).data;
  expect(project.media).toMatchObject({ width: W, height: H, fps: 30 });
});

afterAll(async () => {
  await app.close();
  removeTestMedia();
});

describe('the look in the finished file', () => {
  /**
   * How close the finished file comes to `gradePixel` on the light copy's pixels, in levels of 255.
   * The table itself is exact to a quarter of a level. What is left is the video format: colour is stored as whole
   * numbers at half the picture's sharpness (4:2:0), once in the light copy and once more in the finished file, and H.264
   * rounds both (the light copy most, at its smaller file size). Measured on this clip across the seven looks below:
   * 3.4 at worst, 0.6 to 0.9 on average. The limits leave a little room above that.
   */
  const WORST = 4, MEAN = 1.2;

  const plain: Look = { correct: false, lookId: 'none', strength: 1, warmth: 0, contrast: 0, saturation: 0 };
  const cases: [string, Look][] = [
    ...BUILT_IN_LOOKS.map(l => [l.name, { ...plain, lookId: l.id }] as [string, Look]),
    ['Soft film at 60% with fine-tune', { ...plain, lookId: 'soft-film', strength: 0.6, warmth: -0.15, contrast: 0.2, saturation: 0.3 }],
    ['Warm studio with a correction', { ...plain, lookId: 'warm-studio', correct: true, correction: { black: 0.04, white: 0.93, gamma: 1.12, rGain: 1.05, gGain: 0.99, bGain: 0.94 } }],
    ['fine-tune alone', { ...plain, warmth: 0.4, contrast: -0.3, saturation: -0.5 }],
  ];

  it.each(cases)('%s matches the shared formula', async (_name, look) => {
    const out = await exported({ ...project, look, graphics: [], captions: { ...project.captions, on: false } });
    const before = await frameOf(project.media!.proxy, 45), after = await frameOf(out.export.file!, 45);
    const params = resolveLook(look, []);
    let worst = 0, total = 0, moved = 0;
    for (const c of centres) {
      const from = colourAt(before, c.x, c.y), got = colourAt(after, c.x, c.y);
      const want = gradePixel([from[0] / 255, from[1] / 255, from[2] / 255], params).map(v => v * 255);
      want.forEach((v, i) => {
        const off = Math.abs(v - got[i]!);
        worst = Math.max(worst, off); total += off;
        moved = Math.max(moved, Math.abs(v - from[i]!));
      });
    }
    if (process.env.SHOW_NUMBERS) console.log(_name, 'worst', worst.toFixed(2), 'mean', (total / (centres.length * 3)).toFixed(2));
    // The look really changed the picture, and the file followed it.
    expect(moved).toBeGreaterThan(10);
    expect(worst).toBeLessThan(WORST);
    expect(total / (centres.length * 3)).toBeLessThan(MEAN);
  });

  it('measures the correction itself when the browser never did, and keeps it', async () => {
    const out = await exported({ ...project, look: { ...plain, correct: true }, graphics: [] });
    const c = out.look.correction!;
    expect(c).toBeDefined();
    // The blocks run from level 18 to 235, so the black point is pulled in; the numbers stay inside the safe ranges.
    expect(c.black).toBeGreaterThan(0.03);
    expect(c.white).toBeLessThanOrEqual(1);
    const after = await frameOf(out.export.file!, 45), before = await frameOf(project.media!.proxy, 45);
    const params = resolveLook(out.look, []);
    for (const c2 of centres.slice(0, COLS)) {
      const from = colourAt(before, c2.x, c2.y), got = colourAt(after, c2.x, c2.y);
      gradePixel([from[0] / 255, from[1] / 255, from[2] / 255], params).forEach((v, i) => expect(Math.abs(v * 255 - got[i]!)).toBeLessThan(WORST));
    }
    project = { ...project, updatedAt: out.updatedAt };
  });
});

describe('graphics in the finished file', () => {
  const graphics: Graphic[] = [
    { id: 'g-intro', kind: 'intro', startOut: 0, endOut: 2, text: 'Writing for one reader' },
    { id: 'g-title', kind: 'title', startOut: 3, endOut: 5, text: 'Emma Clarke', sub: 'CEO' },
    { id: 'g-logo', kind: 'logo', startOut: 0, endOut: 999, position: 'top-right' },
  ];
  interface Box { left: number; top: number; right: number; bottom: number; count: number }
  /**
   * Where two frames differ: the box around every changed pixel, as shares of the frame, and how much of the looked-at
   * area changed. `skip` leaves a box out (the logo, when looking for the title).
   * `perRow` is how many changed points a row needs before it counts: with 4, a hair-thin line is left out. (The encoder
   * rounds a sharp edge of the picture a little differently when a graphic sits on that edge further up; seen at 9:16,
   * where an edge between two colour blocks runs straight down from under the logo.)
   */
  function changed(a: Buffer, b: Buffer, w: number, h: number, skip?: Box, perRow = 1): Box {
    const box = { left: 1, top: 1, right: 0, bottom: 0, count: 0 };
    let seen = 0;
    for (let y = 0; y < h; y += 2) {
      const row: number[] = [];
      for (let x = 0; x < w; x += 2) {
        const fx = x / w, fy = y / h;
        if (skip && fx >= skip.left - 0.02 && fx <= skip.right + 0.02 && fy >= skip.top - 0.02 && fy <= skip.bottom + 0.02) continue;
        seen++;
        const i = (y * w + x) * 3;
        if (Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!)) >= 12) row.push(fx);
      }
      if (row.length < perRow) continue;
      box.count += row.length;
      box.left = Math.min(box.left, row[0]!); box.right = Math.max(box.right, row[row.length - 1]!); box.top = Math.min(box.top, y / h); box.bottom = Math.max(box.bottom, y / h);
    }
    box.count /= seen;
    return box;
  }

  it.each([['16:9', 1280, 720], ['9:16', 720, 1280], ['1:1', 720, 720]] as const)('are on where and when they should be at %s', async (aspect, w, h) => {
    const shape = { ...project.export, aspect, height: 720 };
    const bare = await exported({ ...project, graphics: [], export: shape });
    const frames = [0, 30, 59, 75, 92, 120, 149, 175, 230];
    const without = await Promise.all(frames.map(n => frameOf(bare.export.file!, n, w, h)));
    const done = await exported({ ...project, graphics, export: shape });
    const withThem = await Promise.all(frames.map(n => frameOf(done.export.file!, n, w, h)));
    const at = (n: number, skip?: Box) => changed(without[frames.indexOf(n)]!, withThem[frames.indexOf(n)]!, w, h, skip, 4);

    // The intro card covers the whole picture for its two seconds, from the very first frame, in its own colour (#FBFAF7).
    // (A few of the clip's blocks are close to that colour themselves, so "the whole picture" is most of it, edge to edge.)
    for (const n of [0, 30, 59]) {
      const card = at(n);
      expect(card.count).toBeGreaterThan(0.75);
      expect(card.left).toBeLessThan(0.02); expect(card.right).toBeGreaterThan(0.98); expect(card.bottom).toBeGreaterThan(0.98);
    }
    const paper = colourAt(withThem[1]!, Math.round(0.08 * w), Math.round(0.92 * h), w, 4);
    [251, 250, 247].forEach((v, i) => expect(Math.abs(paper[i]! - v)).toBeLessThan(3));

    // After the intro only the logo is on: a small tile in the top right corner, there to the last frames
    // (its end is past the end of the video).
    const logo = at(230);
    expect(logo.count).toBeGreaterThan(0);
    expect(logo.left).toBeGreaterThan(0.6); expect(logo.right).toBeLessThan(0.99); expect(logo.top).toBeGreaterThan(0.02); expect(logo.bottom).toBeLessThan(0.3);
    const side = (logo.right - logo.left) * w;
    expect(side).toBeGreaterThan(0.04 * w); expect(side).toBeLessThan(0.16 * w);
    // The tile is square and white along its top edge.
    expect(Math.abs((logo.bottom - logo.top) * h - side)).toBeLessThan(6);
    colourAt(withThem[8]!, Math.round(((logo.left + logo.right) / 2) * w), Math.round(logo.top * h + side * 0.08), w, 2).forEach(v => expect(v).toBeGreaterThan(240));
    for (const n of [75, 175]) {
      const now = at(n);
      expect(Math.abs(now.left - logo.left)).toBeLessThan(0.01); expect(Math.abs(now.top - logo.top)).toBeLessThan(0.01);
    }

    // The name title is on from 3 s to 5 s (frames 90 to 150), low on the left, and not before or after.
    for (const n of [120, 149]) {
      const title = at(n, logo);
      expect(title.count).toBeGreaterThan(0.005);
      expect(title.left).toBeLessThan(0.12); expect(title.top).toBeGreaterThan(0.5); expect(title.bottom).toBeLessThan(0.8); expect(title.right).toBeLessThan(0.95);
    }
    for (const n of [75, 175, 230]) expect(at(n, logo).count).toBe(0);
    // It eases in: two frames after its start it is partly there.
    expect(at(92, logo).count).toBeGreaterThan(0);
    project = { ...project, updatedAt: done.updatedAt };
  });

  it('uses the brand logo from the library when there is one', async () => {
    const png = path.join(TEST_MEDIA, 'brand.png');
    await mods.ffmpeg(['-f', 'lavfi', '-i', 'color=0xE01030:s=96x96', '-frames:v', '1', png]);
    const logo = `data:image/png;base64,${fs.readFileSync(png).toString('base64')}`;
    const library = (await api<Record<string, unknown>>('GET', '/api/library')).data;
    expect((await api('PUT', '/api/library', { ...library, brand: { logo, name: 'Northwind' } })).status).toBe(200);
    const done = await exported({ ...project, graphics: [graphics[2]!], export: { ...project.export, aspect: '16:9', height: 720 } });
    // The middle of the logo tile is now the brand's red.
    const [r, g, b] = colourAt(await frameOf(done.export.file!, 100), Math.round((1 - 0.03 - 0.0325) * W), Math.round(0.04 * H + 0.0325 * W), W, 4);
    expect(r).toBeGreaterThan(200); expect(g).toBeLessThan(50); expect(b).toBeLessThan(80);
    // No picture drawn for the export is left behind.
    expect(fs.readdirSync(file(`projects/${project.id}`)).filter(f => /^gfx-|look\.cube|\.filter$/.test(f))).toEqual([]);
    project = { ...project, updatedAt: done.updatedAt };
  });
});

describe('what the browser saves is kept', () => {
  it('keeps the brand kit and any field it does not know in the library', async () => {
    const before = (await api<Record<string, unknown>>('GET', '/api/library')).data;
    const sent = { ...before, brand: { name: 'Northwind', colour: '#14BFA6' }, somethingNew: { a: [1, 2, 3] } };
    expect((await api('PUT', '/api/library', sent)).status).toBe(200);
    const after = (await api<Record<string, unknown>>('GET', '/api/library')).data;
    expect(after).toEqual(sent);
    expect((await api('PUT', '/api/library', { looks: [] })).status).toBe(400);
    expect((await api('PUT', '/api/library', { ...before, brand: { logo: 'javascript:alert(1)' } })).status).toBe(400);
  });

  it('keeps splits, the measured correction and any field it does not know in a project', async () => {
    const correction = { black: 0.02, white: 0.95, gamma: 1.05, rGain: 1.01, gGain: 1, bGain: 0.98 };
    const sent = { ...project, updatedAt: new Date().toISOString(), splits: [1.5, 3.25], look: { ...project.look, correct: true, correction }, somethingNew: { deep: ['kept'] }, audio: [{ id: 'a1', kind: 'music', name: 'Bed', startOut: 0, endOut: 4, volume: 0.5, fadeIn: 0.5, futureField: 7 }] };
    expect((await api('PUT', `/api/projects/${project.id}`, sent)).status).toBe(200);
    const after = (await api<Record<string, unknown>>('GET', `/api/projects/${project.id}`)).data;
    expect(after).toMatchObject({ splits: [1.5, 3.25], look: { correction }, somethingNew: { deep: ['kept'] }, audio: [{ futureField: 7, fadeIn: 0.5 }] });
    // The files stay the server's own, whatever is sent.
    expect((after as unknown as Project).media).toEqual(project.media);
    project = after as unknown as Project;
  });
});

describe('music files', () => {
  it('takes a sound file, measures it, draws its sound, and deletes it again', async () => {
    const tone = path.join(TEST_MEDIA, 'tone.mp3');
    await mods.ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3.5', '-c:a', 'libmp3lame', '-b:a', '96k', tone]);
    const res = await upload(`/api/projects/${project.id}/audio`, 'My bed track.mp3', tone);
    expect(res.status).toBe(200);
    const made = await res.json() as { file: string; name: string; duration: number; waveform: string };
    expect(made.file).toMatch(new RegExp(`^projects/${project.id}/music-[\\w-]+\\.mp3$`));
    expect(made.name).toBe('My bed track.mp3');
    expect(made.duration).toBeGreaterThan(3.4); expect(made.duration).toBeLessThan(3.7);
    const wave = JSON.parse(fs.readFileSync(file(made.waveform), 'utf8')) as { perSecond: number; peaks: number[] };
    expect(wave.perSecond).toBe(50);
    expect(Math.abs(wave.peaks.length / 50 - made.duration)).toBeLessThan(0.2);
    expect(Math.max(...wave.peaks)).toBeGreaterThan(0.05);
    // It is served like any other media file.
    expect((await fetch(`${base}/media/${made.file}`, { headers: { range: 'bytes=0-9' } })).status).toBe(206);

    const name = path.basename(made.file);
    expect((await api('DELETE', `/api/projects/${project.id}/audio/${name}`)).status).toBe(200);
    expect(fs.existsSync(file(made.file))).toBe(false);
    expect(fs.existsSync(file(made.waveform))).toBe(false);
    expect((await api('DELETE', `/api/projects/${project.id}/audio/${name}`)).status).toBe(404);
    // Only its own music files can be deleted this way.
    expect((await api('DELETE', `/api/projects/${project.id}/audio/project.json`)).status).toBe(404);
    expect(fs.existsSync(file(`projects/${project.id}/project.json`))).toBe(true);
  });

  it('says so in plain words for a file that is not sound, and keeps nothing', async () => {
    const notes = path.join(TEST_MEDIA, 'notes.mp3');
    fs.writeFileSync(notes, 'not a sound');
    const bad = await upload(`/api/projects/${project.id}/audio`, 'notes.mp3', notes);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('This file could not be read as sound. Try an MP3, WAV or M4A file.');
    const wrong = await upload(`/api/projects/${project.id}/audio`, 'notes.txt', notes);
    expect(wrong.status).toBe(400);
    expect(fs.readdirSync(file(`projects/${project.id}`)).filter(f => f.startsWith('music-'))).toEqual([]);
  });
});
