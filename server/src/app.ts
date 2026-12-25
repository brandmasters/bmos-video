import fs from 'node:fs';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { config, projectsDir } from './config';
import { PlainError } from './errors';
import { projectRoutes } from './routes/projects';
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
  systemRoutes(app);

  // The video element asks for pieces of a file (HTTP Range); the static handler answers those.
  await app.register(fastifyStatic, { root: config.mediaDir, prefix: '/media/', acceptRanges: true, cacheControl: false, decorateReply: false });

  const hasWeb = fs.existsSync(`${config.webDist}/index.html`);
  if (hasWeb) await app.register(fastifyStatic, { root: config.webDist, prefix: '/', wildcard: false });

  app.setNotFoundHandler((req, reply) => {
    const page = req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/media/');
    if (page && hasWeb) return reply.sendFile('index.html');
    if (page) return reply.code(404).type('text/plain').send('The web app is not built yet. Run "npm run build", then start the server again. While building, use http://127.0.0.1:4891.');
    return reply.code(404).send({ error: 'Nothing lives at this address.' });
  });

  return app;
}
