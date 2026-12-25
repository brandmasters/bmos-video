import type { Envelope } from '../analysis/snap';
import { openWav } from '../engines/stt/wav';

const RATE = 16000;
/** 200 measurements a second: one every 5 ms. */
export const ENVELOPE_PER_SECOND = 200;

/** How loud the speech sound file is, every 5 ms. Read a minute at a time; an hour of sound is 720,000 numbers. */
export async function envelopeOf(wavFile: string): Promise<Envelope> {
  const wav = await openWav(wavFile);
  try {
    const per = RATE / ENVELOPE_PER_SECOND;
    const levels = new Float32Array(Math.floor(wav.samples / per));
    const block = RATE * 60;
    for (let from = 0; from < levels.length * per; from += block) {
      const part = await wav.read(from, Math.min(levels.length * per, from + block));
      for (let i = 0; i + per <= part.length; i += per) {
        let sum = 0;
        for (let k = i; k < i + per; k++) sum += part[k]! * part[k]!;
        levels[(from + i) / per] = Math.sqrt(sum / per);
      }
    }
    return { perSecond: ENVELOPE_PER_SECOND, levels };
  } finally {
    await wav.close();
  }
}
