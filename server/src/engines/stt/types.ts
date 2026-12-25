import { PlainError } from '../../errors';

export interface SttWord { text: string; start: number; end: number; confidence?: number }

export interface SttResult {
  /** Stored on the transcript: "local-whisper", "sarvam", "elevenlabs". */
  engine: string;
  language: string;
  words: SttWord[];
}

export type SttProgress = (fraction: number, label?: string) => void;

/** One speech-to-text engine. It gets a 16 kHz mono WAV file and returns every word with its times. */
export interface SttEngine {
  id: string;
  transcribe(wavFile: string, onProgress: SttProgress): Promise<SttResult>;
}

export class NeedsKeyError extends PlainError {
  constructor(engine: string, envName: string) {
    super(`${engine} needs a key. Add ${envName} to the .env file and start the server again, or set STT_ENGINE=local.`, 400);
    this.name = 'NeedsKeyError';
  }
}
