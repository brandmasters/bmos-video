import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DUCK, cutRange, duckEnvelope, musicGainAt, projectDurations, renderSfx, sfxRecipe, speechRegionsOut,
  type AudioClip, type Job, type Project, type Word,
} from '@bmv/shared';
import { TEST_MEDIA, removeTestMedia, useTestMedia } from './helpers';

/**
 * Sound in the finished file, measured: the music's level follows the shared level line (ducking depth and timing),
 * sound effects land where they were put, the whole mix comes out at streaming loudness, and nothing clips.
 * Everything is generated: a silent video, a steady tone for music (so its level can be read off the finished file).
 */
useTestMedia();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RATE = 48000;
let app: FastifyInstance, base: string;
let mods: { finished: typeof import('../src/jobs/queue').finished; ffmpeg: typeof import('../src/media/ffmpeg').ffmpeg };
let sound: typeof import('../src/export/sound');
let project: Project;
let tone: { file: string; duration: number };

const file = (relative: string) => path.join(TEST_MEDIA, relative);
const api = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> => {
  const res = await fetch(base + url, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  return { status: res.status, data: await res.json() as T };
};
async function upload<T>(url: string, name: string, from: string): Promise<T> {
  const form = new FormData();
  form.append('file', await fs.openAsBlob(from), name);
  const res = await fetch(base + url, { method: 'POST', body: form });
  expect(res.status).toBe(200);
  return await res.json() as T;
}
async function exported(p: Project): Promise<Project> {
  expect((await api('PUT', `/api/projects/${p.id}`, { ...p, updatedAt: new Date().toISOString() })).status).toBe(200);
  const { data } = await api<{ job: Job }>('POST', `/api/projects/${p.id}/export`);
  expect(await mods.finished(data.job.id)).toMatchObject({ state: 'done' });
  return (await api<Project>('GET', `/api/projects/${p.id}`)).data;
}
/** The finished file's sound: its left channel, as samples. (Both channels are checked by the loudness meter.) */
async function samplesOf(relative: string): Promise<Float32Array> {
  const parts: Buffer[] = [];
  await mods.ffmpeg(['-i', file(relative), '-vn', '-af', 'pan=mono|c0=c0', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { onData: c => parts.push(c) });
  const all = Buffer.concat(parts);
  return new Float32Array(all.buffer, all.byteOffset, Math.floor(all.length / 4));
}
const rms = (x: Float32Array, start: number, end: number): number => {
  const from = Math.round(start), to = Math.min(x.length, Math.round(end));
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i]! * x[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
};
const loudnessOf = async (relative: string) => sound.readLoudness(await mods.ffmpeg(['-i', file(relative), '-vn', '-af', sound.METER, '-f', 'null', '-'], { logs: true }))!;
const word = (id: string, start: number, end: number): Word => ({ id, text: id, start, end, kind: 'word', para: 0 });

beforeAll(async () => {
  const { buildApp } = await import('../src/app');
  mods = { ...(await import('../src/jobs/queue')), ...(await import('../src/media/ffmpeg')) };
  sound = await import('../src/export/sound');
  app = await buildApp();
  base = await app.listen({ host: '127.0.0.1', port: 0 });

  // Twelve seconds of picture with a sound track that holds nothing: whatever is heard in the export was put there.
  const clip = file('quiet.mp4');
  await mods.ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '12',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  const made = await upload<{ project: Project; job: Job }>('/api/projects', 'quiet.mp4', clip);
  expect(await mods.finished(made.job.id)).toMatchObject({ state: 'done' });
  project = (await api<Project>('GET', `/api/projects/${made.project.id}`)).data;
  expect(project.transcript!.words).toEqual([]);

  // Music: a steady 440 Hz tone on one channel, 30 seconds.
  await mods.ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=30', '-af', 'volume=4', '-ac', '1', '-c:a', 'pcm_s16le', file('tone.wav')]);
  tone = await upload<{ file: string; duration: number }>(`/api/projects/${project.id}/audio`, 'tone.wav', file('tone.wav'));
  expect(tone.duration).toBeCloseTo(30, 1);
});

afterAll(async () => {
  await app.close();
  removeTestMedia();
});

describe('the voice chain', () => {
  it('is the preview\'s own chain, number for number', () => {
    const preview = fs.readFileSync(path.join(repo, 'web', 'src', 'audio', 'voice.ts'), 'utf8');
    const block = /export const VOICE_CHAIN = (\{[\s\S]*?\}) as const;/.exec(preview)![1]!.replace(/\/\*\*[\s\S]*?\*\//g, '');
    // eslint-disable-next-line no-new-func
    const theirs = new Function(`return (${block});`)() as Record<string, unknown>;
    const { denoise: _denoise, ...ours } = sound.VOICE;
    expect(ours).toEqual(theirs);
  });

  it('takes steady noise down between words and leaves the words as loud as they were', async () => {
    // Half a second of "voice" (three tones), half a second of nothing, over steady pink noise.
    const voice = "aevalsrc='0.25*(sin(300*2*PI*t)+0.6*sin(900*2*PI*t)+0.3*sin(2400*2*PI*t))*lt(mod(t,1),0.5)':s=48000:d=12";
    await mods.ffmpeg(['-f', 'lavfi', '-i', voice, '-f', 'lavfi', '-i', 'anoisesrc=c=pink:r=48000:a=0.03:d=12:seed=7', '-filter_complex', 'amix=inputs=2:normalize=0', '-c:a', 'pcm_s16le', file('noisy.wav')]);
    const through = async (filters: string[]): Promise<{ words: number; gaps: number }> => {
      const parts: Buffer[] = [];
      await mods.ffmpeg(['-i', file('noisy.wav'), '-af', filters.join(','), '-ac', '1', '-f', 'f32le', 'pipe:1'], { onData: c => parts.push(c) });
      const all = Buffer.concat(parts), x = new Float32Array(all.buffer, all.byteOffset, Math.floor(all.length / 4));
      // The last six seconds, once the filter has learned the noise; the middle of each half second.
      let words = 0, gaps = 0;
      for (let s = 6; s < 12; s++) { words += rms(x, (s + 0.1) * RATE, (s + 0.4) * RATE) / 6; gaps += rms(x, (s + 0.6) * RATE, (s + 0.9) * RATE) / 6; }
      return { words: 20 * Math.log10(words), gaps: 20 * Math.log10(gaps) };
    };
    const chain = sound.voiceFilters();
    expect(chain[0]).toMatch(/^afftdn=/);
    const withIt = await through(chain), without = await through(chain.slice(1));
    console.log(`voice clean-up: noise between words ${without.gaps.toFixed(1)} dB -> ${withIt.gaps.toFixed(1)} dB, words ${without.words.toFixed(1)} dB -> ${withIt.words.toFixed(1)} dB`);
    expect(without.gaps - withIt.gaps).toBeGreaterThan(3);
    expect(Math.abs(without.words - withIt.words)).toBeLessThan(0.5);
  });
});

describe('music and sound effects in the finished file', () => {
  it('writes the level line from the shared numbers', () => {
    const clip: AudioClip = { id: 'a', kind: 'music', name: 'Tone', file: 'x', startOut: 1, endOut: 9, volume: 0.6, duck: true, fadeIn: 0.5, fadeOut: 2 };
    const duck = duckEnvelope([{ start: 3, end: 5 }]);
    const line = sound.gainLine(clip, duck, 10);
    expect(line.length).toBe(10 * sound.GAIN_RATE + sound.GAIN_RATE);
    for (let t = 1; t < 9; t += 0.0375) expect(line[Math.round(t * sound.GAIN_RATE)]!).toBeCloseTo(musicGainAt(clip, Math.round(t * sound.GAIN_RATE) / sound.GAIN_RATE, duck, 10), 6);
    // Outside the clip the line carries on level (the clip's edges are cut on the music itself), so it never jumps.
    expect(line[0]).toBe(0);
    let jump = 0;
    for (let k = 1; k < line.length; k++) jump = Math.max(jump, Math.abs(line[k]! - line[k - 1]!));
    expect(jump).toBeLessThan(0.6 / (0.15 * sound.GAIN_RATE) * 1.01);
  });

  it('lowers the music under speech exactly as the shared level line says, lands the effect on its moment, and comes out at streaming loudness', async () => {
    // "Speech" from 3.0 to 5.0 s of the recording, and a cut before it, so output time is not source time.
    let p: Project = { ...project, transcript: { engine: 'test', language: 'en', silences: [], words: [word('w1', 3.0, 3.6), word('w2', 3.7, 4.3), word('w3', 4.4, 5.0)] } };
    p = cutRange(p, 0.5, 1.0);
    const out = projectDurations(p).out;
    expect(out).toBeCloseTo(11.5, 3);
    const music: AudioClip = { id: 'm1', kind: 'music', name: 'Tone', file: tone.file, duration: tone.duration, startOut: 1, endOut: 10.5, offset: 2, volume: 0.8, duck: true, fadeIn: 0.5, fadeOut: 1.5, loop: false };
    const tick: AudioClip = { id: 's1', kind: 'sfx', sfx: 'tick', name: 'Tick', startOut: 8.5, endOut: 8.57, volume: 0.7 };
    const regions = speechRegionsOut(p);
    expect(regions).toEqual([{ start: 2.25, end: 4.75 }]);
    const duck = duckEnvelope(regions);

    const done = await exported({ ...p, audio: [music, tick] });
    const x = await samplesOf(done.export.file!);
    expect(Math.abs(x.length / RATE - out)).toBeLessThan(0.05);

    // The tone's level, 50 ms at a time, against the shared `musicGainAt` at the same samples. One number is unknown:
    // the steady gain the loudness step applied to the whole mix. It is read where the music is fully up.
    const expectedRms = (from: number, to: number): number => {
      let sum = 0;
      for (let i = from; i < to; i += 8) { const g = musicGainAt(music, i / RATE, duck, out); sum += g * g; }
      return Math.sqrt(sum / Math.ceil((to - from) / 8)) * Math.SQRT1_2;
    };
    const win = RATE / 20;
    // `overall` is that gain times the tone's own height in its file (TONE).
    const overall = rms(x, 6.5 * RATE, 7.5 * RATE) / expectedRms(6.5 * RATE, 7.5 * RATE);
    let worst = 0, checked = 0;
    for (let from = 0; from + win <= x.length; from += win) {
      const t = from / RATE;
      if (t + 0.05 > 8.45 && t < 8.7) continue;   // the tick is on top of the music here
      const want = expectedRms(from, from + win) * overall, got = rms(x, from, from + win);
      if (want < 0.004 * overall) { expect(got).toBeLessThan(0.01 * overall); continue; }
      worst = Math.max(worst, Math.abs(got / want - 1));
      checked++;
    }
    const depth = 20 * Math.log10(rms(x, 3 * RATE, 4.5 * RATE) / rms(x, 6.5 * RATE, 7.5 * RATE));
    // Timing: half way down the 0.15 s going down (2.175 s), and half way up the 0.4 s coming back (4.95 s).
    const half = (t: number) => rms(x, Math.round((t - 0.01) * RATE), Math.round((t + 0.01) * RATE)) / (overall * 0.8 * Math.SQRT1_2);
    console.log(`music level against the shared line: worst ${(worst * 100).toFixed(2)}% over ${checked} windows; ducked by ${depth.toFixed(2)} dB (shared: ${(20 * Math.log10(DUCK.low)).toFixed(2)} dB); half way down ${half(2.175).toFixed(3)}, half way up ${half(4.95).toFixed(3)} (shared: 0.625)`);
    expect(checked).toBeGreaterThan(150);
    expect(worst).toBeLessThan(0.03);
    expect(Math.abs(depth - 20 * Math.log10(DUCK.low))).toBeLessThan(0.2);
    expect(Math.abs(half(2.175) - 0.625)).toBeLessThan(0.03);
    expect(Math.abs(half(4.95) - 0.625)).toBeLessThan(0.03);
    // Silent before the clip starts and after it ends.
    expect(rms(x, 0.1 * RATE, 0.95 * RATE)).toBeLessThan(0.002 * overall);
    expect(rms(x, 10.6 * RATE, 11.4 * RATE)).toBeLessThan(0.002 * overall);

    // The tick: sharp against a smooth tone, so the first sample that bends this hard is where it starts.
    const bendOfTone = 0.8 * overall * Math.pow((2 * Math.PI * 440) / RATE, 2);
    let first = -1;
    for (let i = 2; i < x.length; i++) if (Math.abs(x[i]! - 2 * x[i - 1]! + x[i - 2]!) > bendOfTone * 12) { first = i; break; }
    console.log(`sound effect placed at 8.500 s, found at ${(first / RATE).toFixed(4)} s`);
    expect(Math.abs(first / RATE - 8.5)).toBeLessThan(0.004);
    // And it is the shared effect at its own level: its loudest moment, over the tone.
    const recipe = renderSfx(sfxRecipe('tick')!, RATE);
    let peak = 0, heard = 0;
    for (const v of recipe) peak = Math.max(peak, Math.abs(v));
    for (let i = Math.round(8.5 * RATE); i < Math.round(8.57 * RATE); i++) heard = Math.max(heard, Math.abs(x[i]!));
    const TONE = 0.5, mixGain = overall / TONE;
    console.log(`tick: loudest moment ${(heard / mixGain).toFixed(3)} before the loudness gain (the effect alone ${(peak * 0.7).toFixed(3)}, the tone under it up to ${(0.8 * TONE).toFixed(2)})`);
    expect(heard / mixGain).toBeGreaterThan(peak * 0.7 * 0.7);
    expect(heard / mixGain).toBeLessThan(peak * 0.7 + 0.8 * TONE + 0.03);

    const loud = await loudnessOf(done.export.file!);
    console.log(`music-only mix: ${loud.integrated} LUFS, true peak ${loud.truePeak} dBTP`);
    expect(loud.integrated).toBeGreaterThan(-17); expect(loud.integrated).toBeLessThan(-15);
    expect(loud.truePeak).toBeLessThan(-1.5);
    // Nothing the export made for the sound is left behind.
    expect(fs.readdirSync(file(`projects/${project.id}`)).filter(f => /^(gain-|sfx-|sound\.filter)/.test(f))).toEqual([]);
    project = { ...project, updatedAt: done.updatedAt };
  });

  it('starts a short track again when it loops, from where its start was trimmed, and holds loud peaks under the ceiling', async () => {
    // A two-second track: a tone for its first second, nothing for its second. Looping, it is heard every other second.
    await mods.ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.9*sin(440*2*PI*t)*lt(t,1)':s=48000:d=2", '-c:a', 'pcm_s16le', file('blink.wav')]);
    const blink = await upload<{ file: string; duration: number }>(`/api/projects/${project.id}/audio`, 'blink.wav', file('blink.wav'));
    const music: AudioClip = { id: 'm2', kind: 'music', name: 'Blink', file: blink.file, duration: 2, startOut: 0, endOut: 12, offset: 0.5, volume: 1, duck: false, fadeIn: 0, fadeOut: 0, loop: true };
    // And a loud click every second in the video's own place, far above the tone: the peaks the limiter is for.
    const clicks: AudioClip[] = Array.from({ length: 11 }, (_, i) => ({ id: `c${i}`, kind: 'sfx' as const, sfx: 'soft-pop', name: 'Soft pop', startOut: i + 0.75, endOut: i + 0.95, volume: 1 }));
    const done = await exported({ ...project, audio: [{ ...music, volume: 0.05 }, ...clicks] });
    const x = await samplesOf(done.export.file!);
    // With 0.5 s trimmed off: tone until 0.5, quiet until 1.5, tone until 2.5, and so on (`audioFilePos`).
    const on = rms(x, 2.0 * RATE, 2.4 * RATE), off = rms(x, 1.05 * RATE, 1.45 * RATE), later = rms(x, 10.0 * RATE, 10.4 * RATE), offLater = rms(x, 9.05 * RATE, 9.45 * RATE);
    expect(on).toBeGreaterThan(off * 20);
    expect(Math.abs(later / on - 1)).toBeLessThan(0.05);
    expect(later).toBeGreaterThan(offLater * 20);
    const loud = await loudnessOf(done.export.file!);
    console.log(`peaky mix (held by the limiter): ${loud.integrated} LUFS, true peak ${loud.truePeak} dBTP`);
    expect(loud.truePeak).toBeLessThan(-1.5);
    expect(loud.integrated).toBeGreaterThan(-17.5); expect(loud.integrated).toBeLessThan(-15);
    let top = 0, where = 0;
    x.forEach((v, i) => { if (Math.abs(v) > top) { top = Math.abs(v); where = i; } });
    console.log(`loudest sample ${top.toFixed(3)} at ${(where / RATE).toFixed(4)} s of ${(x.length / RATE).toFixed(3)} s`);
    expect(top).toBeLessThan(0.89);
  });

  it('says so, and still makes the video, when the music is a file only the browser has', async () => {
    const local: AudioClip = { id: 'm3', kind: 'music', name: 'Kept in the browser', file: 'local:trk_1', startOut: 0, endOut: 12, volume: 0.5 };
    const done = await exported({ ...project, updatedAt: new Date().toISOString(), audio: [local] });
    expect(done.steps.find(s => s.key === 'export')).toMatchObject({ status: 'review', summary: '180p ready, music left out' });
    expect(done.export.file).toMatch(/export-\d+\.mp4$/);
  });
});
