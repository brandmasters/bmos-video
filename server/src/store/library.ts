import fs from 'node:fs/promises';
import path from 'node:path';
import { BUILT_IN_LOOKS, defaultWorkflows, type Brand, type SavedLook, type Workflow } from '@bmv/shared';
import { config } from '../config';
import { writeJson } from './projects';

/**
 * What the team shares across videos. `brand` is the brand kit (the logo as a data URL, a name, a colour).
 * Anything else a newer browser sends is kept as it came, so a field added later is never lost on the way through.
 */
export interface Library { workflows: Workflow[]; looks: SavedLook[]; brand?: Brand; [added: string]: unknown }

const file = (): string => path.join(config.mediaDir, 'library.json');

export async function readLibrary(): Promise<Library> {
  try {
    return JSON.parse(await fs.readFile(file(), 'utf8')) as Library;
  } catch {
    return { workflows: defaultWorkflows(), looks: BUILT_IN_LOOKS };
  }
}

export async function writeLibrary(library: Library): Promise<Library> {
  await fs.mkdir(config.mediaDir, { recursive: true });
  await writeJson(file(), library);
  return library;
}
