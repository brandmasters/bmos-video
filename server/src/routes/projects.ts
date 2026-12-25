import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import type { Project } from '@bmv/shared';
import { projectDir } from '../config';
import { PlainError } from '../errors';
import { startExport } from '../jobs/exportJob';
import { startImport, startTranscribe } from '../jobs/importJob';
import { hasJob } from '../jobs/queue';
import { SAMPLE_FILE, SAMPLE_TITLE, makeSample } from '../media/sample';
import { createProject, deleteProject, listProjects, readProject, writeProject } from '../store/projects';

type WithId = { Params: { id: string } };

const titleOf = (fileName: string): string => path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, ' ').trim() || 'Untitled video';

function extensionOf(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '.mp4';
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
  app.put<WithId & { Body: Project }>('/api/projects/:id', async (req, reply) => {
    const stored = await readProject(req.params.id);
    const sent = req.body;
    if (!sent || sent.id !== stored.id || sent.version !== 1 || !Array.isArray(sent.cuts)) throw new PlainError('That is not a saved copy of this video.');
    if (sent.updatedAt < stored.updatedAt) return reply.code(409).send({ error: 'This video was changed somewhere else after you opened it. Open it again to carry on.', updatedAt: stored.updatedAt });
    // What the server made stays the server's: the files, and the last finished export.
    const rendered = stored.export.file ? { file: stored.export.file, renderedAt: stored.export.renderedAt } : {};
    return writeProject({ ...sent, media: stored.media, export: { ...sent.export, ...rendered } }, false);
  });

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

  app.post<WithId>('/api/projects/:id/export', async req => {
    const project = await readProject(req.params.id);
    if (hasJob(project.id, 'import')) throw new PlainError('This video has not finished coming in yet.', 409);
    if (hasJob(project.id, 'export')) throw new PlainError('This video is already being exported.', 409);
    return { job: startExport(project) };
  });
}
