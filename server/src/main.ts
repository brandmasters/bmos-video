import { buildApp } from './app';
import { config } from './config';
import { startScheduler } from './publish/posts';
import { sweepSounds } from './media/music';
import { readLibrary } from './store/library';
import { recover } from './store/projects';

const app = await buildApp();
await recover();
// Music files nothing uses any more (a track that was swapped for another) are cleared away once they are a day old.
void sweepSounds((await readLibrary()).workflows).catch(err => console.error('[music]', err));
startScheduler();
await app.listen({ host: config.host, port: config.port });
console.log(`Brandmasters Video Editor is at http://${config.host}:${config.port} (videos in ${config.mediaDir}, speech engine: ${config.sttEngine})`);
