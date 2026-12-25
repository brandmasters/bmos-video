import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const envFile = path.join(REPO, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const mediaDir = path.resolve(REPO, process.env.MEDIA_DIR ?? 'media');

export const config = {
  version: '0.1.0',
  host: '127.0.0.1',
  port: Number(process.env.PORT ?? 4890),
  mediaDir,
  /** Speech models and caption fonts are fetched or made once and kept here. Never in git. */
  modelsDir: path.resolve(REPO, process.env.MODELS_DIR ?? path.join(mediaDir, 'models')),
  fontsDir: path.join(mediaDir, 'fonts'),
  webDist: path.join(REPO, 'web', 'dist'),
  sttEngine: process.env.STT_ENGINE ?? 'local',
  sttLocalModel: process.env.STT_LOCAL_MODEL ?? 'onnx-community/whisper-small.en_timestamped',
  sttLanguage: process.env.STT_LANGUAGE ?? 'en',
};

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isSafeId = (id: string): boolean => SAFE_ID.test(id);

export const projectsDir = (): string => path.join(config.mediaDir, 'projects');

export const projectDir = (id: string): string => path.join(projectsDir(), id);

/** Path of a project file as stored in the document: relative to the media folder, forward slashes. */
export const mediaPath = (id: string, file: string): string => `projects/${id}/${file}`;

export const absolute = (relative: string): string => path.join(config.mediaDir, relative);
