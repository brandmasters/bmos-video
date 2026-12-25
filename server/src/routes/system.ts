import type { FastifyInstance } from 'fastify';
import { subscribe } from '../bus';
import { config, libraryDir } from '../config';
import { NotFoundError, PlainError } from '../errors';
import { getJob } from '../jobs/queue';
import { FFMPEG_VERSION } from '../media/ffmpeg';
import { deleteSound, storeSound, sweepSounds } from '../media/music';
import { readLibrary, writeLibrary, type Library } from '../store/library';
import { allProjects } from '../store/projects';

export function systemRoutes(app: FastifyInstance): void {
  app.get('/api/health', () => ({ ok: true, version: config.version, ffmpeg: FFMPEG_VERSION, engine: config.sttEngine }));

  app.get<{ Params: { id: string } }>('/api/jobs/:id', req => {
    const job = getJob(req.params.id);
    if (!job) throw new NotFoundError('That job');
    return job;
  });

  // Server-Sent Events: one open line per browser tab, down which job and project updates are pushed.
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(': connected\n\n');
    const stop = subscribe(e => res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
    const beat = setInterval(() => res.write(': still here\n\n'), 25_000);
    req.raw.on('close', () => { stop(); clearInterval(beat); });
  });

  // Each workflow says how many videos use it.
  app.get('/api/library', async () => {
    const [library, projects] = await Promise.all([readLibrary(), allProjects()]);
    return { ...library, workflows: library.workflows.map(w => ({ ...w, usedOn: projects.filter(p => p.workflowId === w.id).length })) };
  });

  app.put<{ Body: Library }>('/api/library', async req => {
    const sent = req.body;
    if (!sent || typeof sent !== 'object' || !Array.isArray(sent.workflows) || !Array.isArray(sent.looks)) throw new PlainError('A library needs a list of workflows and a list of looks.');
    if (sent.brand !== undefined && (sent.brand === null || typeof sent.brand !== 'object' || Array.isArray(sent.brand))) throw new PlainError('The brand kit was not sent in a form this server knows.');
    if (sent.brand?.logo !== undefined && !/^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(String(sent.brand.logo))) throw new PlainError('The logo needs to be a PNG, JPEG, WebP or SVG picture.');
    // The whole library is kept as sent: the brand kit, and any field a newer browser adds.
    const saved = await writeLibrary(sent);
    // A track no workflow or video uses any more (and that is over a day old) is cleared away.
    void sweepSounds(saved.workflows).catch(err => console.error('[music]', err));
    return saved;
  });

  // A workflow's own track: kept in `library/`, so every video that workflow edits can use it.
  app.post('/api/library/audio', req => storeSound(req, libraryDir(), 'library'));

  app.delete<{ Params: { name: string } }>('/api/library/audio/:name', async req => {
    await deleteSound(libraryDir(), 'library', req.params.name, (await readLibrary()).workflows);
    return { ok: true };
  });
}
