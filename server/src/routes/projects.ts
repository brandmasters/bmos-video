import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { defaultSteps, emptyProject, makeCaptionLines, newId, versionRoot, withServerParts, type Project } from '@bmv/shared';
import { mediaPath, projectDir } from '../config';
import { NotFoundError, PlainError } from '../errors';
import { startExport } from '../jobs/exportJob';
import { startImport, startTranscribe } from '../jobs/importJob';
import { hasJob } from '../jobs/queue';
import { makeWaveform } from '../media/derive';
import { ffprobe } from '../media/ffmpeg';
import { SAMPLE_FILE, SAMPLE_TITLE, makeSample } from '../media/sample';
import { plan, planKey } from '../publish/posts';
import { readLibrary } from '../store/library';
import { allProjects, createProject, deleteProject, inTurn, listProjects, readProject, setStep, updateProject, writeProject } from '../store/projects';
import { startWorkflow } from '../workflow/run';

type WithId = { Params: { id: string } };

const titleOf = (fileName: string): string => path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, ' ').trim() || 'Untitled video';

function extensionOf(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '.mp4';
}

/** Sound files the music step takes. */
const SOUND_TYPES = ['.mp3', '.wav', '.m4a', '.aac', '.ogg'];
const SOUND_NAME = /^music-[A-Za-z0-9_-]{1,40}\.(mp3|wav|m4a|aac|ogg)$/;
const waveformOf = (name: string): string => `${name}.waveform.json`;

/** Length of a sound file in seconds. Throws when the file holds no sound. */
async function soundLength(file: string): Promise<number> {
  const raw = JSON.parse(await ffprobe(['-print_format', 'json', '-show_format', '-show_streams', file])) as { streams?: { codec_type?: string; duration?: string }[]; format?: { duration?: string } };
  const sound = raw.streams?.find(s => s.codec_type === 'audio');
  const seconds = Number(raw.format?.duration ?? sound?.duration ?? 0);
  if (!sound || !(seconds > 0)) throw new Error('no sound in this file');
  return Math.round(seconds * 1000) / 1000;
}

export function projectRoutes(app: FastifyInstance): void {
  app.get('/api/projects', () => listProjects());

  // The upload goes straight from the network to the disk, a piece at a time, so its size does not matter.
  app.post('/api/projects', async req => {
    if (!req.isMultipart()) throw new PlainError('Send the video as a form upload, in a field called "file".');
    const project = await createProject('Untitled video');
    const fields: Record<string, string> = {};
    let stored: { sourceName: string; originalName: string } | null = null;
    try {
      for await (const part of req.parts()) {
        if (part.type === 'field') { if (typeof part.value === 'string') fields[part.fieldname] = part.value; continue; }
        if (part.fieldname !== 'file' || stored) { part.file.resume(); continue; }
        const sourceName = `source${extensionOf(part.filename)}`;
        await pipeline(part.file, createWriteStream(path.join(projectDir(project.id), sourceName)));
        stored = { sourceName, originalName: part.filename };
      }
      if (!stored) throw new PlainError('No video came with that upload. Choose a file and try again.');
    } catch (err) {
      await deleteProject(project.id);
      throw err;
    }
    const titled = await writeProject({
      ...project,
      title: fields.title?.trim() || titleOf(stored.originalName),
      ...(fields.workflowId ? { workflowId: fields.workflowId } : {}),
    });
    return { project: titled, job: startImport(titled, stored.sourceName, stored.originalName) };
  });

  app.post('/api/projects/sample', async () => {
    const project = await createProject(SAMPLE_TITLE);
    try {
      await makeSample(projectDir(project.id));
    } catch (err) {
      await deleteProject(project.id);
      throw err;
    }
    return { project, job: startImport(project, SAMPLE_FILE, 'sample.mp4') };
  });

  app.get<WithId>('/api/projects/:id', req => readProject(req.params.id));

  // The browser is the editor: the last save wins, but an older copy than the stored one is refused.
  // The parts the server writes (files, the yes, the posts: `withServerParts`) are never taken from a save.
  app.put<WithId & { Body: Project }>('/api/projects/:id', (req, reply) => inTurn(req.params.id, async () => {
    const stored = await readProject(req.params.id);
    const sent = req.body;
    if (!sent || sent.id !== stored.id || sent.version !== 1 || !Array.isArray(sent.cuts) || !Array.isArray(sent.steps) || !sent.export || !sent.approval || !sent.schedule) throw new PlainError('That is not a saved copy of this video.');
    if (sent.updatedAt < stored.updatedAt) return reply.code(409).send({ error: 'This video was changed somewhere else after you opened it. Open it again to carry on.', updatedAt: stored.updatedAt });
    let next = withServerParts(sent, stored);
    // A new channel, day or time on an approved video plans its posts again.
    const replanned = next.approval.state === 'approved' && planKey(stored) !== planKey(next);
    if (replanned) next = plan(next, new Date());
    return writeProject(next, replanned);
  }));

  app.delete<WithId>('/api/projects/:id', async req => {
    await readProject(req.params.id);
    await deleteProject(req.params.id);
    return { ok: true };
  });

  app.post<WithId>('/api/projects/:id/transcribe', async req => {
    const project = await readProject(req.params.id);
    if (hasJob(project.id, 'import') || hasJob(project.id, 'transcribe')) throw new PlainError('This video is already being listened to.', 409);
    return { job: startTranscribe(project) };
  });

  app.post<WithId & { Body?: { aspect?: string; height?: number } }>('/api/projects/:id/export', async req => {
    const project = await readProject(req.params.id);
    if (hasJob(project.id, 'import')) throw new PlainError('This video has not finished coming in yet.', 409);
    if (hasJob(project.id, 'export')) throw new PlainError('This video is already being exported.', 409);
    const ask = req.body && typeof req.body === 'object' ? req.body : {};
    return { job: startExport(project, { ...(ask.aspect !== undefined ? { aspect: String(ask.aspect) } : {}), ...(ask.height !== undefined ? { height: Number(ask.height) } : {}) }) };
  });

  // The same video again for another channel. The new version plays the very same recording (nothing is copied),
  // starts from the same words, and is edited by the chosen workflow exactly like an upload.
  app.post<WithId & { Body?: { workflowId?: string; channel?: string } }>('/api/projects/:id/repurpose', async req => {
    const from = await readProject(req.params.id);
    if (!from.media) throw new PlainError('This video has not finished coming in yet.', 409);
    const workflowId = String(req.body?.workflowId ?? '');
    const channel = String(req.body?.channel ?? '').trim().slice(0, 80);
    if (!(await readLibrary()).workflows.some(w => w.id === workflowId)) throw new PlainError('That workflow is not saved any more. Pick another one.');
    const root = versionRoot(from);
    const made = await createProject(from.title, workflowId);
    const base = { ...emptyProject(made.id, from.title), createdAt: made.createdAt };
    const fresh: Project = {
      ...base, workflowId, parentId: root, ...(channel ? { channel } : {}), status: 'editing-itself',
      media: from.media, transcript: from.transcript, speaker: from.speaker,
      // The retakes that were found come along; which take is kept is the new workflow's own choice.
      takeGroups: from.takeGroups, steps: defaultSteps(),
    };
    fresh.captions = { ...fresh.captions, lines: makeCaptionLines(fresh) };
    const project = await writeProject(fresh);
    const versions = (await allProjects()).filter(p => p.parentId === root).length;
    await updateProject(from.id, doc => setStep(doc, 'repurpose', 'done', `${versions} version${versions === 1 ? '' : 's'}`));
    startWorkflow(project.id);
    return { project };
  });

  // Music for the music step. The file goes straight to the project's folder, a piece at a time, like a video does.
  // The document is not touched here: the browser adds the clip to `project.audio` with the `file` this returns.
  app.post<WithId>('/api/projects/:id/audio', async req => {
    const project = await readProject(req.params.id);
    if (!req.isMultipart()) throw new PlainError('Send the sound as a form upload, in a field called "file".');
    const dir = projectDir(project.id);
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
      return { file: mediaPath(project.id, stored.name), name: stored.originalName, duration, waveform: mediaPath(project.id, waveformOf(stored.name)) };
    } catch (err) {
      await Promise.all([file, path.join(dir, waveformOf(stored.name))].map(f => fs.rm(f, { force: true })));
      throw new PlainError('This file could not be read as sound. Try an MP3, WAV or M4A file.', 400, { cause: err });
    }
  });

  app.delete<{ Params: { id: string; name: string } }>('/api/projects/:id/audio/:name', async req => {
    const project = await readProject(req.params.id);
    const { name } = req.params;
    if (!SOUND_NAME.test(name)) throw new NotFoundError('That sound file');
    const dir = projectDir(project.id);
    if (!(await fs.stat(path.join(dir, name)).catch(() => null))) throw new NotFoundError('That sound file');
    await Promise.all([name, waveformOf(name)].map(f => fs.rm(path.join(dir, f), { force: true })));
    return { ok: true };
  });
}
