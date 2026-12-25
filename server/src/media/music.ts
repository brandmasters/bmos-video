import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyRequest } from 'fastify';
import { newId, stepOf, type Project, type Workflow } from '@bmv/shared';
import { config, libraryDir, projectDir, projectsDir } from '../config';
import { NotFoundError, PlainError } from '../errors';
import { makeWaveform } from './derive';
import { ffprobe } from './ffmpeg';

/**
 * Music files people add: a track for one video lives in that video's folder, a workflow's own track in `library/`.
 * Either way it is `music-<id>.<ext>` with its drawn sound beside it, and the document points at it by its media path.
 */

/** Sound files the music step takes. */
const SOUND_TYPES = ['.mp3', '.wav', '.m4a', '.aac', '.ogg'];
export const SOUND_NAME = /^music-[A-Za-z0-9_-]{1,40}\.(mp3|wav|m4a|aac|ogg)$/;
const waveformOf = (name: string): string => `${name}.waveform.json`;
/** A file nobody points at is only cleared away once it is this old, so a track added a moment ago (or an Undo) is safe. */
const SWEEP_AFTER_MS = 24 * 3600 * 1000;

export interface StoredSound { file: string; name: string; duration: number; waveform: string }

/** Length of a sound file in seconds. Throws when the file holds no sound. */
async function soundLength(file: string): Promise<number> {
  const raw = JSON.parse(await ffprobe(['-print_format', 'json', '-show_format', '-show_streams', file])) as { streams?: { codec_type?: string; duration?: string }[]; format?: { duration?: string } };
  const sound = raw.streams?.find(s => s.codec_type === 'audio');
  const seconds = Number(raw.format?.duration ?? sound?.duration ?? 0);
  if (!sound || !(seconds > 0)) throw new Error('no sound in this file');
  return Math.round(seconds * 1000) / 1000;
}

/**
 * Takes an uploaded sound file into `dir` (a piece at a time, like a video) and draws its sound.
 * `prefix` is `dir` as documents name it, relative to the media folder ("projects/p_1" or "library").
 */
export async function storeSound(req: FastifyRequest, dir: string, prefix: string): Promise<StoredSound> {
  if (!req.isMultipart()) throw new PlainError('Send the sound as a form upload, in a field called "file".');
  await fs.mkdir(dir, { recursive: true });
  let stored: { name: string; originalName: string } | null = null;
  for await (const part of req.parts()) {
    if (part.type === 'field' || part.fieldname !== 'file' || stored) { if (part.type === 'file') part.file.resume(); continue; }
    const ext = path.extname(part.filename).toLowerCase();
    if (!SOUND_TYPES.includes(ext)) { part.file.resume(); throw new PlainError('That kind of sound file is not supported. Use an MP3, WAV, M4A, AAC or OGG file.'); }
    const name = `${newId('music').replace(/_/g, '-')}${ext}`;
    await pipeline(part.file, createWriteStream(path.join(dir, name)));
    stored = { name, originalName: part.filename };
  }
  if (!stored) throw new PlainError('No sound file came with that upload. Choose a file and try again.');
  const file = path.join(dir, stored.name);
  try {
    const duration = await soundLength(file);
    await makeWaveform(file, path.join(dir, waveformOf(stored.name)), true);
    return { file: `${prefix}/${stored.name}`, name: stored.originalName, duration, waveform: `${prefix}/${waveformOf(stored.name)}` };
  } catch (err) {
    await removeSound(dir, stored.name);
    throw new PlainError('This file could not be read as sound. Try an MP3, WAV or M4A file.', 400, { cause: err });
  }
}

export async function removeSound(dir: string, name: string): Promise<void> {
  await Promise.all([name, waveformOf(name)].map(f => fs.rm(path.join(dir, f), { force: true })));
}

async function readDocs(): Promise<Project[]> {
  const ids = await fs.readdir(projectsDir()).catch(() => [] as string[]);
  const docs = await Promise.all(ids.map(async id => { try { return JSON.parse(await fs.readFile(path.join(projectDir(id), 'project.json'), 'utf8')) as Project; } catch { return null; } }));
  return docs.filter((p): p is Project => p !== null);
}

/** Every music file a saved video or a saved workflow points at, as media paths. */
export async function soundsInUse(workflows: Workflow[]): Promise<Set<string>> {
  const used = new Set<string>();
  for (const p of await readDocs()) for (const c of p.audio ?? []) if (c.file) used.add(c.file);
  for (const w of workflows) { const track = stepOf(w, 'music')?.choice.track; if (typeof track === 'string' && track) used.add(track); }
  return used;
}

/**
 * Deletes one music file. Refused (409) while a saved video or workflow still plays it, so a file can be asked to go
 * as soon as the person removes it, and still be there if they change their mind before the save.
 */
export async function deleteSound(dir: string, prefix: string, name: string, workflows: Workflow[]): Promise<void> {
  if (!SOUND_NAME.test(name) || !(await fs.stat(path.join(dir, name)).catch(() => null))) throw new NotFoundError('That sound file');
  if ((await soundsInUse(workflows)).has(`${prefix}/${name}`)) throw new PlainError('That track is still used, so it was kept.', 409);
  await removeSound(dir, name);
}

/** Clears away music files that nothing points at any more and that are over a day old. Returns how many went. */
export async function sweepSounds(workflows: Workflow[], now: number = Date.now()): Promise<number> {
  const used = await soundsInUse(workflows);
  const ids = await fs.readdir(projectsDir()).catch(() => [] as string[]);
  const places = [{ dir: libraryDir(), prefix: 'library' }, ...ids.map(id => ({ dir: projectDir(id), prefix: `projects/${id}` }))];
  let gone = 0;
  for (const { dir, prefix } of places) {
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!SOUND_NAME.test(name) || used.has(`${prefix}/${name}`)) continue;
      const stat = await fs.stat(path.join(dir, name)).catch(() => null);
      if (!stat || now - stat.mtimeMs < SWEEP_AFTER_MS) continue;
      await removeSound(dir, name);
      gone++;
    }
  }
  return gone;
}

export const mediaDirOf = (prefix: string): string => path.join(config.mediaDir, prefix);
