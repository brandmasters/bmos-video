import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { wavBytes, type Job, type Project, type Workflow } from '@bmv/shared';
import type { ServerEvent } from '../src/bus';
import { TEST_MEDIA, removeTestMedia, useTestMedia } from './helpers';

/**
 * What the app and the server agreed on when they were first run together: a save from an old copy is refused, the
 * "video changed" event is small, and music files are kept by the server, guarded while something still uses them.
 */
useTestMedia();

let app: FastifyInstance, base: string;
const events: ServerEvent[] = [];
let music: typeof import('../src/media/music');

const file = (relative: string) => path.join(TEST_MEDIA, relative);
const call = async <T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> => {
  const res = await fetch(base + url, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, data: await res.json() as T };
};
const get = async (id: string): Promise<Project> => (await call<Project>('GET', `/api/projects/${id}`)).data;
/** One second of a 440 Hz tone, as a WAV upload. */
async function uploadTone(url: string, name = 'Tone.wav'): Promise<{ status: number; data: { file: string; name: string; duration: number; waveform: string; error?: string } }> {
  const rate = 48000, data = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate) * 0.2);
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(wavBytes([data], rate))], { type: 'audio/wav' }), name);
  const res = await fetch(base + url, { method: 'POST', body: form });
  return { status: res.status, data: await res.json() as { file: string; name: string; duration: number; waveform: string } };
}

let project: Project;

beforeAll(async () => {
  const { buildApp } = await import('../src/app');
  const { subscribe } = await import('../src/bus');
  const { finished } = await import('../src/jobs/queue');
  music = await import('../src/media/music');
  app = await buildApp();
  base = await app.listen({ host: '127.0.0.1', port: 0 });
  subscribe(e => { events.push(e); });
  const made = (await call<{ project: Project; job: Job }>('POST', '/api/projects/sample')).data;
  expect(await finished(made.job.id)).toMatchObject({ state: 'done' });
  project = await get(made.project.id);
});

afterAll(async () => {
  await app.close();
  removeTestMedia();
});

describe('saving from two windows', () => {
  it('takes a save made from the stored copy, and tells every window with a small event', async () => {
    events.length = 0;
    const mine = { ...project, title: 'First window', updatedAt: new Date(Date.now() + 5).toISOString() };
    const saved = await call<Project>('PUT', `/api/projects/${project.id}`, mine, { 'x-base': project.updatedAt });
    expect(saved.status).toBe(200);
    expect(saved.data.title).toBe('First window');
    const told = events.filter(e => e.event === 'project');
    expect(told).toHaveLength(1);
    // The event says which video and how new, never the whole document.
    expect(told[0]!.data).toEqual({ id: project.id, updatedAt: saved.data.updatedAt });
    project = saved.data;
  });

  it('refuses a save that started from an older copy, even when its own clock is ahead, and keeps what is stored', async () => {
    const old = project.updatedAt;
    const first = await call<Project>('PUT', `/api/projects/${project.id}`, { ...project, title: 'Window one', updatedAt: new Date(Date.now() + 10).toISOString() }, { 'x-base': old });
    expect(first.status).toBe(200);
    // The second window never saw that save: it still works from `old`, and its clock runs a minute ahead.
    const second = await call<{ error: string; updatedAt: string }>('PUT', `/api/projects/${project.id}`, { ...project, title: 'Window two', updatedAt: new Date(Date.now() + 60000).toISOString() }, { 'x-base': old });
    expect(second.status).toBe(409);
    expect(second.data.error).toMatch(/changed somewhere else/);
    expect(second.data.updatedAt).toBe(first.data.updatedAt);
    expect((await get(project.id)).title).toBe('Window one');
    project = await get(project.id);
  });

  it('still refuses an older copy from an app that sends no base', async () => {
    const stale = await call('PUT', `/api/projects/${project.id}`, { ...project, title: 'Stale', updatedAt: new Date(new Date(project.updatedAt).getTime() - 1000).toISOString() });
    expect(stale.status).toBe(409);
    expect((await get(project.id)).title).toBe('Window one');
  });
});

describe('music files', () => {
  it('keeps a track for one video in its folder, with its drawn sound, and plays it back from /media', async () => {
    const up = await uploadTone(`/api/projects/${project.id}/audio`, 'My tune.wav');
    expect(up.status).toBe(200);
    expect(up.data.file).toMatch(new RegExp(`^projects/${project.id}/music-[\\w-]+\\.wav$`));
    expect(up.data).toMatchObject({ name: 'My tune.wav', duration: 1, waveform: `${up.data.file}.waveform.json` });
    expect(fs.existsSync(file(up.data.file))).toBe(true);
    expect(fs.existsSync(file(up.data.waveform))).toBe(true);
    expect((await fetch(`${base}/media/${up.data.file}`)).status).toBe(200);

    // Used by the saved video: it cannot be deleted. Let go of it and save: it can.
    const name = path.basename(up.data.file);
    const withMusic = { ...project, audio: [{ id: 'a1', kind: 'music' as const, name: 'My tune', file: up.data.file, startOut: 0, duration: 1, gain: 0.3, duck: true }], updatedAt: new Date(Date.now() + 20).toISOString() };
    const saved = await call<Project>('PUT', `/api/projects/${project.id}`, withMusic, { 'x-base': project.updatedAt });
    expect(saved.status).toBe(200);
    const kept = await call<{ error: string }>('DELETE', `/api/projects/${project.id}/audio/${name}`);
    expect(kept.status).toBe(409);
    expect(kept.data.error).toBe('That track is still used, so it was kept.');
    expect(fs.existsSync(file(up.data.file))).toBe(true);
    const without = await call<Project>('PUT', `/api/projects/${project.id}`, { ...saved.data, audio: [], updatedAt: new Date(Date.now() + 40).toISOString() }, { 'x-base': saved.data.updatedAt });
    expect(without.status).toBe(200);
    project = without.data;
    expect((await call('DELETE', `/api/projects/${project.id}/audio/${name}`)).status).toBe(200);
    expect(fs.existsSync(file(up.data.file))).toBe(false);
    expect(fs.existsSync(file(up.data.waveform))).toBe(false);
    expect((await call('DELETE', `/api/projects/${project.id}/audio/${name}`)).status).toBe(404);
  });

  it('refuses a file that is not sound, in plain words, and leaves nothing behind', async () => {
    const form = new FormData();
    form.append('file', new Blob(['not sound at all'], { type: 'audio/mpeg' }), 'broken.mp3');
    const res = await fetch(`${base}/api/projects/${project.id}/audio`, { method: 'POST', body: form });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('This file could not be read as sound. Try an MP3, WAV or M4A file.');
    expect(fs.readdirSync(file(`projects/${project.id}`)).filter(n => n.startsWith('music-'))).toEqual([]);
  });

  it('keeps a workflow\'s own track in the library, guarded while a saved workflow uses it, and sweeps old unused files', async () => {
    const up = await uploadTone('/api/library/audio', 'House tune.wav');
    expect(up.status).toBe(200);
    expect(up.data.file).toMatch(/^library\/music-[\w-]+\.wav$/);
    const name = path.basename(up.data.file);
    const library = (await call<{ workflows: Workflow[] }>('GET', '/api/library')).data;
    const workflows = library.workflows.map((w, i) => (i ? w : { ...w, steps: w.steps.map(s => (s.key === 'music' ? { ...s, on: true, choice: { ...s.choice, track: up.data.file, trackName: 'House tune' } } : s)) }));
    expect((await call('PUT', '/api/library', { ...library, workflows })).status).toBe(200);
    expect((await call('DELETE', `/api/library/audio/${name}`)).status).toBe(409);

    // A day-old file nothing points at is cleared away; the used one, however old, stays; a fresh unused one stays too.
    const stray = await uploadTone('/api/library/audio', 'Stray.wav');
    const fresh = await uploadTone('/api/library/audio', 'Fresh.wav');
    const old = new Date(Date.now() - 25 * 3600 * 1000);
    for (const f of [up.data.file, stray.data.file]) fs.utimesSync(file(f), old, old);
    expect(await music.sweepSounds(workflows)).toBe(1);
    expect(fs.existsSync(file(up.data.file))).toBe(true);
    expect(fs.existsSync(file(stray.data.file))).toBe(false);
    expect(fs.existsSync(file(stray.data.waveform))).toBe(false);
    expect(fs.existsSync(file(fresh.data.file))).toBe(true);

    expect((await call('PUT', '/api/library', library)).status).toBe(200);
    expect((await call('DELETE', `/api/library/audio/${name}`)).status).toBe(200);
    expect(fs.existsSync(file(up.data.file))).toBe(false);
  });
});

describe('one export at a time', () => {
  it('refuses a second export of the same video while the first runs, and says so', async () => {
    const first = await call<{ job: Job }>('POST', `/api/projects/${project.id}/export`, { aspect: '16:9', height: 720 });
    expect(first.status).toBe(200);
    const second = await call<{ error: string }>('POST', `/api/projects/${project.id}/export`, { aspect: '9:16', height: 720 });
    expect(second.status).toBe(409);
    expect(second.data.error).toBe('This video is already being exported.');
    const { finished } = await import('../src/jobs/queue');
    expect(await finished(first.data.job.id)).toMatchObject({ state: 'done' });
    // "As recorded" keeps the recording's own frame and is filed under the nearest shape.
    const source = await call<{ job: Job }>('POST', `/api/projects/${project.id}/export`, { aspect: 'source', height: 720 });
    expect(source.status).toBe(200);
    expect(await finished(source.data.job.id)).toMatchObject({ state: 'done' });
    const done = await get(project.id);
    expect(Object.keys(done.export.files ?? {})).toEqual(['16:9']);
  });
});
