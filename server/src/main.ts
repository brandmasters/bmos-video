import { buildApp } from './app';
import { config } from './config';
import { startScheduler } from './publish/posts';
import { recover } from './store/projects';

const app = await buildApp();
await recover();
startScheduler();
await app.listen({ host: config.host, port: config.port });
console.log(`Brandmasters Video Editor is at http://${config.host}:${config.port} (videos in ${config.mediaDir}, speech engine: ${config.sttEngine})`);
