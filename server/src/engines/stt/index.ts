import { PlainError } from '../../errors';
import { elevenlabs, sarvam } from './keyed';
import { local } from './local';
import type { SttEngine } from './types';

const engines: Record<string, SttEngine> = { local, sarvam, elevenlabs };

/** The engine named by `STT_ENGINE` in the .env file. */
export function sttEngine(name: string): SttEngine {
  const engine = engines[name];
  if (!engine) throw new PlainError(`There is no speech engine called "${name}". Use local, sarvam or elevenlabs in STT_ENGINE.`);
  return engine;
}

export type { SttEngine, SttResult, SttWord } from './types';
