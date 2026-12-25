import { PlainError } from '../../errors';
import { NeedsKeyError, type SttEngine } from './types';

/** An engine that runs on someone else's servers and needs a key. The calls themselves come with the keys. */
function keyed(id: string, name: string, envName: string): SttEngine {
  return {
    id,
    async transcribe() {
      if (!process.env[envName]) throw new NeedsKeyError(name, envName);
      throw new PlainError(`${name} is not connected yet. Set STT_ENGINE=local for now.`, 501);
    },
  };
}

export const sarvam = keyed('sarvam', 'Sarvam', 'SARVAM_API_KEY');
export const elevenlabs = keyed('elevenlabs', 'ElevenLabs', 'ELEVENLABS_API_KEY');
