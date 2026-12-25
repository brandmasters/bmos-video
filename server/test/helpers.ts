import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Tests keep their videos in a folder of their own, and share the speech model with the real media folder. */
export const TEST_MEDIA = path.join(repo, 'media', `test-${process.pid}`);

export function useTestMedia(): void {
  process.env.MODELS_DIR ??= path.join(process.env.MEDIA_DIR ? path.resolve(repo, process.env.MEDIA_DIR) : path.join(repo, 'media'), 'models');
  process.env.MEDIA_DIR = TEST_MEDIA;
  process.env.STT_ENGINE = 'local';
}

export const removeTestMedia = (): void => fs.rmSync(TEST_MEDIA, { recursive: true, force: true });
