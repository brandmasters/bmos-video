import type { FastifyInstance } from 'fastify';
import { subscribe } from '../bus';
import { config } from '../config';
import { NotFoundError, PlainError } from '../errors';
import { getJob } from '../jobs/queue';
import { FFMPEG_VERSION } from '../media/ffmpeg';
import { readLibrary, writeLibrary, type Library } from '../store/library';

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

  app.get('/api/library', () => readLibrary());

  app.put<{ Body: Library }>('/api/library', req => {
    const { workflows, looks } = req.body ?? {};
    if (!Array.isArray(workflows) || !Array.isArray(looks)) throw new PlainError('A library needs a list of workflows and a list of looks.');
    return writeLibrary({ workflows, looks });
  });
}
