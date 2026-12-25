import fs from 'node:fs';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { config, projectsDir } from './config';
import { webFile } from './web';
import { PlainError } from './errors';
import { projectRoutes } from './routes/projects';
import { publishRoutes } from './routes/publish';
import { systemRoutes } from './routes/system';

/** Builds the server: the API, the media folder, and the built web app when there is one. */
export async function buildApp(): Promise<FastifyInstance> {
  fs.mkdirSync(projectsDir(), { recursive: true });
  // A whole document with a long transcript is a few megabytes of JSON.
  const app = Fastify({ bodyLimit: 64 * 1024 * 1024 });

  await app.register(multipart, { limits: { fileSize: Infinity, files: 1 } });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof PlainError) return reply.code(err.status).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) console.error(err);
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong on the server. Try again.' : (err as Error).message });
  });

  projectRoutes(app);
  publishRoutes(app);
  systemRoutes(app);

  // The video element asks for pieces of a file (HTTP Range); the static handler answers those.
  await app.register(fastifyStatic, { root: config.mediaDir, prefix: '/media/', acceptRanges: true, cacheControl: false, decorateReply: false });

  // The built web app is read from disk on every request, so a fresh `npm run build` shows up without a restart.
  app.setNotFoundHandler(async (req, reply) => {
    const page = (req.method === 'GET' || req.method === 'HEAD') && !req.url.startsWith('/api/') && !req.url.startsWith('/media/');
    if (!page) return reply.code(404).send({ error: 'Nothing lives at this address.' });
    const found = await webFile(req.url);
    if (!found && req.url.startsWith('/assets/')) return reply.code(404).type('text/plain').send('That file is not part of the web app as it is built now. Load the page again.');
    if (!found) return reply.code(404).type('text/plain').send('The web app is not built yet. Run "npm run build". While building, use http://127.0.0.1:4891.');
    reply.header('content-length', found.size).header('cache-control', found.cache).type(found.type);
    return reply.send(req.method === 'HEAD' ? '' : fs.createReadStream(found.file));
  });

  return app;
}
