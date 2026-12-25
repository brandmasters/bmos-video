import { buildApp } from './app';
import { config } from './config';
import { recover } from './store/projects';

const app = await buildApp();
await recover();
await app.listen({ host: config.host, port: config.port });
console.log(`Brandmasters Video Editor is at http://${config.host}:${config.port} (videos in ${config.mediaDir}, speech engine: ${config.sttEngine})`);
