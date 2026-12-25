import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keepBestTakes, outputDuration, removeFillers, shortenSilences, cutRange, makeCaptionLines, type Job, type Project } from '@bmv/shared';
import { TEST_MEDIA, removeTestMedia, useTestMedia } from './helpers';

useTestMedia();

let app: FastifyInstance;
let base: string;
let seen: { event: string; data: unknown }[] = [];
let mods: {
  finished: typeof import('../src/jobs/queue').finished;
  ffmpeg: typeof import('../src/media/ffmpeg').ffmpeg;
  ffprobe: typeof import('../src/media/ffmpeg').ffprobe;
};

beforeAll(async () => {
  const { buildApp } = await import('../src/app');
  const { subscribe } = await import('../src/bus');
  mods = { ...(await import('../src/jobs/queue')), ...(await import('../src/media/ffmpeg')) };
  app = await buildApp();
  base = await app.listen({ host: '127.0.0.1', port: 0 });
  subscribe(e => seen.push(e));
});

afterAll(async () => {
  await app.close();
  removeTestMedia();
});

const api = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> => {
  const res = await fetch(base + url, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  return { status: res.status, data: await res.json() as T };
};

const file = (relative: string) => path.join(TEST_MEDIA, relative);

/** Length of each stream of a finished file, by kind. */
async function streams(relative: string): Promise<Record<string, number>> {
  const raw = JSON.parse(await mods.ffprobe(['-print_format', 'json', '-show_streams', file(relative)])) as { streams: { codec_type: string; duration: string }[] };
  return Object.fromEntries(raw.streams.map(s => [s.codec_type, Number(s.duration)]));
}

async function exported(p: Project): Promise<{ project: Project; streams: Record<string, number> }> {
  expect((await api('PUT', `/api/projects/${p.id}`, p)).status).toBe(200);
  const { data } = await api<{ job: Job }>('POST', `/api/projects/${p.id}/export`);
  expect(await mods.finished(data.job.id)).toMatchObject({ state: 'done', progress: 1 });
  const project = (await api<Project>('GET', `/api/projects/${p.id}`)).data;
  expect(project.export.file).toMatch(/export-\d+\.mp4$/);
  return { project, streams: await streams(project.export.file!) };
}

describe('the spoken sample, from import to export', () => {
  let project: Project;

  it('imports: light copy, waveform, pictures, script', async () => {
    const made = await api<{ project: Project; job: Job }>('POST', '/api/projects/sample');
    expect(made.data.project.status).toBe('importing');
    expect(await mods.finished(made.data.job.id)).toMatchObject({ state: 'done' });
    project = (await api<Project>('GET', `/api/projects/${made.data.project.id}`)).data;

    const media = project.media!;
    expect(project.status).toBe('needs-you');
    expect(media).toMatchObject({ width: 1280, height: 720, fps: 30, hasAudio: true });
    for (const f of [media.file, media.proxy, media.waveform, media.thumbs]) expect(fs.statSync(file(f)).size).toBeGreaterThan(500);
    expect(fs.existsSync(file(`projects/${project.id}/audio.wav`))).toBe(false);
    const wave = JSON.parse(fs.readFileSync(file(media.waveform), 'utf8')) as { perSecond: number; peaks: number[] };
    expect(wave.perSecond).toBe(50);
    expect(Math.abs(wave.peaks.length / 50 - media.duration)).toBeLessThan(0.6);
    expect(Math.max(...wave.peaks)).toBeGreaterThan(0.1);

    const labels = seen.filter(e => e.event === 'job').map(e => (e.data as Job).label);
    expect(labels).toEqual(expect.arrayContaining(['Making a light copy', 'Listening to the speech']));
  });

  it('finds words with rising times, fillers, pauses and the retake, and cuts nothing', () => {
    const words = project.transcript!.words;
    expect(words.length).toBeGreaterThan(45);
    words.forEach((w, i) => {
      expect(w.end).toBeGreaterThan(w.start);
      if (i) expect(w.start).toBeGreaterThanOrEqual(words[i - 1]!.start);
    });
    const fillers = words.filter(w => w.kind === 'filler').map(w => w.text.toLowerCase().replace(/[^a-z]/g, ''));
    expect(fillers).toEqual(expect.arrayContaining(['um', 'uh', 'basically']));
    expect(project.transcript!.silences.some(s => s.end - s.start > 1)).toBe(true);
    expect(project.takeGroups.length).toBeGreaterThanOrEqual(1);
    const group = project.takeGroups[0]!;
    expect(group.takes.length).toBeGreaterThanOrEqual(2);
    expect(group.takes.find(t => t.id === group.keptTakeId)!.note).toBe('Clean and finished');
    expect(project.cuts).toEqual([]);
    expect(project.captions.lines.length).toBeGreaterThan(5);
    expect(project.captions.lines.every(l => l.text.length <= 42)).toBe(true);
  });

  it('serves the light copy in pieces and lists the video', async () => {
    const res = await fetch(`${base}/media/${project.media!.proxy}`, { headers: { range: 'bytes=0-99' } });
    expect(res.status).toBe(206);
    expect((await res.arrayBuffer()).byteLength).toBe(100);
    const list = (await api<{ id: string; thumb: string }[]>('GET', '/api/projects')).data;
    expect(list.find(s => s.id === project.id)!.thumb).toContain('poster.jpg');
  });

  it('exports the one-click edit at the right length, with picture and sound', async () => {
    let edited = shortenSilences(keepBestTakes(removeFillers(project).project)).project;
    edited = { ...edited, look: { ...edited.look, correct: true, lookId: 'warm-studio' }, captions: { ...edited.captions, on: true, style: 'word-by-word' } };
    edited = { ...edited, captions: { ...edited.captions, lines: makeCaptionLines(edited) } };
    const want = outputDuration(edited.cuts, edited.media!.duration);
    expect(want).toBeLessThan(edited.media!.duration - 5);

    const out = await exported(edited);
    expect(Math.abs(out.streams.video! - want)).toBeLessThan(0.15);
    expect(Math.abs(out.streams.audio! - want)).toBeLessThan(0.15);
    expect(Math.abs(out.streams.video! - out.streams.audio!)).toBeLessThan(0.05);
    project = out.project;
  });

  it('exports the other shapes at their own size, keeps one file for each shape, and replaces a shape made again', async () => {
    const exports = () => fs.readdirSync(file(`projects/${project.id}`)).filter(f => f.startsWith('export-')).sort();
    // The first export was "as recorded": a wide recording, so its file is kept as the wide one.
    expect(Object.keys(project.export.files ?? {})).toEqual(['16:9']);
    expect(project.export.files!['16:9']!.file).toBe(project.export.file);
    for (const [style, aspect, w, h] of [['clean-line', '9:16', 1080, 1920], ['bold-pop', '1:1', 1080, 1080]] as const) {
      expect((await api('PUT', `/api/projects/${project.id}`, { ...project, captions: { ...project.captions, style } })).status).toBe(200);
      const { data } = await api<{ job: Job }>('POST', `/api/projects/${project.id}/export`, { aspect });
      expect(data.job).toMatchObject({ kind: 'export', aspect });
      expect(await mods.finished(data.job.id)).toMatchObject({ state: 'done' });
      project = (await api<Project>('GET', `/api/projects/${project.id}`)).data;
      const made = project.export.files![aspect]!;
      expect(made).toMatchObject({ file: project.export.file, height: 1080 });
      const raw = JSON.parse(await mods.ffprobe(['-print_format', 'json', '-show_streams', file(made.file)])) as { streams: { codec_type: string; width?: number; height?: number; duration: string }[] };
      expect(raw.streams.find(s => s.codec_type === 'video')).toMatchObject({ width: w, height: h });
      expect(Number(raw.streams.find(s => s.codec_type === 'video')!.duration)).toBeGreaterThan(5);
      // The save did not choose this shape: the project's own choice is the person's.
      expect(project.export.aspect).toBe('source');
    }
    expect(exports()).toEqual(['export-1.mp4', 'export-2.mp4', 'export-3.mp4']);
    expect(project.steps.find(s => s.key === 'export')).toMatchObject({ status: 'done', summary: '1080p ready' });

    // The tall one again, framed to the left edge at 720p: its older file goes, the other shapes stay.
    expect((await api('PUT', `/api/projects/${project.id}`, { ...project, export: { ...project.export, cropX: 0, file: 'made/up.mp4', files: {} } })).status).toBe(200);
    const again = await api<{ job: Job }>('POST', `/api/projects/${project.id}/export`, { aspect: '9:16', height: 720 });
    expect(await mods.finished(again.data.job.id)).toMatchObject({ state: 'done' });
    project = (await api<Project>('GET', `/api/projects/${project.id}`)).data;
    expect(exports()).toEqual(['export-1.mp4', 'export-3.mp4', 'export-4.mp4']);
    expect(Object.keys(project.export.files!).sort()).toEqual(['16:9', '1:1', '9:16']);
    expect(project.export.files!['9:16']).toMatchObject({ file: `projects/${project.id}/export-4.mp4`, height: 720 });
    expect(project.export.cropX).toBe(0);

    // A size the recording is too small for, and a shape that does not exist, are refused in plain words.
    expect(await api('POST', `/api/projects/${project.id}/export`, { aspect: '16:9', height: 2160 })).toMatchObject({ status: 400, data: { error: expect.stringContaining('too small for 4K') } });
    expect((await api('POST', `/api/projects/${project.id}/export`, { aspect: '4:3' })).status).toBe(400);
  });

  it('refuses an older copy and deletes cleanly', async () => {
    const old = { ...project, updatedAt: '2020-01-01T00:00:00.000Z' };
    expect((await api('PUT', `/api/projects/${project.id}`, old)).status).toBe(409);
    expect((await api('DELETE', `/api/projects/${project.id}`)).status).toBe(200);
    expect((await api('GET', `/api/projects/${project.id}`)).status).toBe(404);
    expect(fs.existsSync(file(`projects/${project.id}`))).toBe(false);
  });
});

describe('uploads', () => {
  async function upload(name: string, from: string): Promise<{ project: Project; job: Job }> {
    const form = new FormData();
    form.append('title', 'Flash and beep');
    form.append('file', await fs.openAsBlob(from), name);
    const res = await fetch(`${base}/api/projects`, { method: 'POST', body: form });
    expect(res.status).toBe(200);
    return await res.json() as { project: Project; job: Job };
  }

  it('keeps picture and sound together after forty cuts', async () => {
    // A clip that is black and silent, except for the first tenth of every second: white, with a beep.
    const clip = file('flash.mp4');
    await mods.ffmpeg(['-f', 'lavfi', '-i', "color=black:s=320x180:r=30,drawbox=t=fill:c=white:enable='lt(mod(n,30),3)'", '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(880*2*PI*t)*lt(mod(t,1),0.1)':s=48000",
      '-t', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    const made = await upload('flash-and-beep.mp4', clip);
    expect(made.project.title).toBe('Flash and beep');
    expect(await mods.finished(made.job.id)).toMatchObject({ state: 'done' });
    let p = (await api<Project>('GET', `/api/projects/${made.project.id}`)).data;
    expect(p.media!.duration).toBeCloseTo(60, 0);

    // Forty cuts at awkward, off-frame times.
    p = { ...p, cuts: [] };
    for (let i = 0; i < 40; i++) p = cutRange(p, 0.37 + i * 1.4142, 0.37 + i * 1.4142 + 0.3 + (i % 7) * 0.0931);
    const want = outputDuration(p.cuts, p.media!.duration);
    const out = await exported(p);
    expect(Math.abs(out.streams.video! - want)).toBeLessThan(0.15);
    expect(Math.abs(out.streams.video! - out.streams.audio!)).toBeLessThan(0.05);

    // In the finished file, every white frame must still have its beep, and every black frame its silence.
    const result = file(out.project.export.file!);
    const picture = await raw(['-i', result, '-vf', 'scale=4:4,format=gray', '-f', 'rawvideo']);
    const sound = await raw(['-i', result, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le']);
    const frames = Math.floor(picture.length / 16);
    let wrong = 0, flashes = 0;
    for (let f = 0; f < frames; f++) {
      const white = picture[f * 16]! > 128;
      // Listen to the middle of the frame, away from the 4 ms fades at each join.
      let loud = 0;
      for (let s = f * 1600 + 480; s < f * 1600 + 1120 && s * 2 + 1 < sound.length; s++) loud = Math.max(loud, Math.abs(sound.readInt16LE(s * 2)));
      if (white) flashes++;
      if (white !== loud > 1000) wrong++;
    }
    expect(flashes).toBeGreaterThan(100);
    expect(wrong).toBe(0);
  });

  it('says so in plain words when the file is not a video, and the project still opens', async () => {
    const notVideo = file('notes.mp4');
    fs.writeFileSync(notVideo, 'this is not a video');
    const made = await upload('notes.mp4', notVideo);
    const job = await mods.finished(made.job.id);
    expect(job).toMatchObject({ state: 'failed', error: 'This file could not be read as a video. Try an MP4 or MOV file.' });
    const p = (await api<Project>('GET', `/api/projects/${made.project.id}`)).data;
    expect(p.status).toBe('failed');
    expect(p.steps.find(s => s.key === 'cut')).toMatchObject({ status: 'failed' });
  });

  async function raw(args: string[]): Promise<Buffer> {
    const parts: Buffer[] = [];
    await mods.ffmpeg([...args, 'pipe:1'], { onData: chunk => parts.push(chunk) });
    return Buffer.concat(parts);
  }
});

describe('engines that need a key', () => {
  it('say which key is missing', async () => {
    const { sttEngine } = await import('../src/engines/stt');
    delete process.env.SARVAM_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    await expect(sttEngine('sarvam').transcribe('x.wav', () => {})).rejects.toThrow('Sarvam needs a key. Add SARVAM_API_KEY');
    await expect(sttEngine('elevenlabs').transcribe('x.wav', () => {})).rejects.toThrow('ElevenLabs needs a key. Add ELEVENLABS_API_KEY');
    expect(() => sttEngine('nope')).toThrow('There is no speech engine called "nope"');
  });
});
