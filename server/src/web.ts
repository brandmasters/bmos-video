import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

/** Vite puts a hash of the file's content in the name of everything under `assets/`: such a file never changes. */
const HASHED = /^assets\/.+[-.][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

export interface WebFile { file: string; type: string; size: number; cache: string }

const fileAt = async (file: string): Promise<number | null> => {
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? stat.size : null;
};

/**
 * The file of the built web app that answers `url`, looked up on disk each time: a new build is served at once.
 * An address that is not a file is a page of the app, so it gets `index.html`, which is never kept by the browser
 * (it names the current build's files). Returns null when the app has not been built.
 */
export async function webFile(url: string, root: string = config.webDist): Promise<WebFile | null> {
  let relative = '';
  try { relative = decodeURIComponent(url.split(/[?#]/)[0]!).replace(/^\/+/, ''); } catch { relative = ''; }
  const file = path.join(root, relative);
  const inside = relative && !relative.includes('\0') && (file === root || file.startsWith(root + path.sep));
  const size = inside ? await fileAt(file) : null;
  if (size !== null && relative !== 'index.html') {
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    return { file, type, size, cache: HASHED.test(relative.split(path.sep).join('/')) ? 'public, max-age=31536000, immutable' : 'no-cache' };
  }
  // A missing file with a file's ending (an old build's script, say) must not come back as the page: the browser would try to run it.
  if (size === null && /^assets\//.test(relative)) return null;
  const index = path.join(root, 'index.html');
  const indexSize = await fileAt(index);
  return indexSize === null ? null : { file: index, type: TYPES['.html']!, size: indexSize, cache: 'no-store' };
}
