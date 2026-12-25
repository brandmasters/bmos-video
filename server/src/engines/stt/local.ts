import { config } from '../../config';
import { tidyWords } from './tidy';
import type { SttEngine, SttProgress } from './types';
import type { SttWord } from './types';
import { openWav } from './wav';
import { firstHole, joinWindows, stuck, unheard, unstick, voicedFrames, windowsOf } from './windows';

const SAMPLE_RATE = 16000;

/**
 * Whisper writes tidy text and leaves out "um" and "uh". Shown a line of earlier speech that is full of them,
 * it keeps them. This line is given to the model as "what was said just before"; it never appears in the result.
 */
const KEEP_FILLERS = ' Um, uh, so, like, I was, um, thinking, uh, you know, hmm, yeah.';

/** The few parts of the transformers.js Whisper pipeline this file uses. */
interface Tensor { tolist(): number[][] }
type TensorMaker = new (type: string, data: BigInt64Array | Float32Array, dims: number[]) => Tensor;
interface Generated { sequences: Tensor; token_timestamps: Tensor }
type Generate = (args: Record<string, unknown>) => Promise<Generated>;
interface Whisper {
  (audio: Float32Array, options: Record<string, unknown>): Promise<{ chunks: { text: string; timestamp: [number | null, number | null] }[] }>;
  tokenizer: { encode(text: string, options: { add_special_tokens: boolean }): number[]; model: { tokens_to_ids: Map<string, number> } };
  model: {
    generate: Generate;
    _prepare_generation_config(config: null, kwargs: Record<string, unknown>): Record<string, unknown>;
    _retrieve_init_tokens(config: Record<string, unknown>): number[];
  };
}

interface Loaded { whisper: Whisper; hint: { on: boolean } }

let loaded: Promise<Loaded> | null = null;

async function load(onProgress: SttProgress): Promise<Loaded> {
  const { pipeline, env, Tensor } = await import('@huggingface/transformers');
  env.cacheDir = config.modelsDir;
  const files = new Map<string, [number, number]>();
  const began = Date.now();
  const build = pipeline as unknown as (task: string, model: string, options: Record<string, unknown>) => Promise<Whisper>;
  const whisper = await build('automatic-speech-recognition', config.sttLocalModel, {
    dtype: 'q8',
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== 'progress' || !p.file || !p.total) return;
      files.set(p.file, [p.loaded ?? 0, p.total]);
      const [got, all] = [...files.values()].reduce(([a, b], [x, y]) => [a + x, b + y], [0, 0]);
      // Reading a model that is already here takes a moment and needs no message.
      if (Date.now() - began > 2000) onProgress(0, `Getting the speech model, first time only (${Math.round((got / all) * 100)}%)`);
    },
  });

  // Put the filler-friendly line in front of every stretch of sound, then take it out of what comes back.
  const prefix = [whisper.tokenizer.model.tokens_to_ids.get('<|startofprev|>')!, ...whisper.tokenizer.encode(KEEP_FILLERS, { add_special_tokens: false })];
  const generate = whisper.model.generate.bind(whisper.model);
  const makeTensor = Tensor as unknown as TensorMaker;
  const hint = { on: true };
  whisper.model.generate = async args => {
    if (!hint.on) return generate(args);
    const { inputs: _inputs, ...kwargs } = args;
    const start = whisper.model._retrieve_init_tokens(whisper.model._prepare_generation_config(null, { ...kwargs }));
    const out = await generate({ ...args, decoder_input_ids: [...prefix, ...start] });
    const tokens = out.sequences.tolist()[0]!.slice(prefix.length).map(Number);
    const times = out.token_timestamps.tolist()[0]!.slice(prefix.length);
    out.sequences = new makeTensor('int64', BigInt64Array.from(tokens.map(BigInt)), [1, tokens.length]);
    out.token_timestamps = new makeTensor('float32', Float32Array.from(times), [1, times.length]);
    return out;
  };
  return { whisper, hint };
}

/** Whisper on this computer, through ONNX. No key, no system installs; the model is fetched once into the models folder. */
export const local: SttEngine = {
  id: 'local-whisper',
  async transcribe(wavFile, onProgress) {
    loaded ??= load(onProgress).catch(err => { loaded = null; throw err; });
    const { whisper, hint } = await loaded;
    const english = config.sttLocalModel.includes('.en');
    const options = { return_timestamps: 'word', ...(english ? {} : { language: config.sttLanguage, task: 'transcribe' }) };

    // The sound is read one 30-second window at a time, so a long talk needs no more memory than a short clip.
    const wav = await openWav(wavFile);
    try {
      const seconds = wav.samples / SAMPLE_RATE;
      const windows = windowsOf(seconds);
      let words: SttWord[] = [];
      // On some voices the filler line fails window after window (seen: a scripted address). After two in a row it is
      // left off for the next four windows, then tried once more: a file it never suits costs a fifth more time, not double.
      let lineFailed = 0, rest = 0;
      for (const [n, win] of windows.entries()) {
        const audio = await wav.read(win.start * SAMPLE_RATE, win.end * SAMPLE_RATE);
        const voiced = voicedFrames(audio);
        let heard: SttWord[] = [];
        const notes: string[] = [];
        // A window with no sound in it is not given to the model at all: on silence it makes words up.
        if (voiced.some(v => v === 1)) {
          const hear = async (from: number, to: number, withHint: boolean): Promise<SttWord[]> => {
            hint.on = withHint;
            const part = audio.subarray(Math.floor(from * SAMPLE_RATE), Math.ceil(to * SAMPLE_RATE));
            const out = await whisper(part, options);
            const words = tidyWords(out.chunks.map(c => ({ text: c.text, start: c.timestamp[0], end: c.timestamp[1] })), part.length / SAMPLE_RATE);
            return words.map(w => ({ ...w, start: w.start + from, end: w.end + from }));
          };
          const length = audio.length / SAMPLE_RATE;
          const useLine = rest === 0;
          if (!useLine) rest--;
          heard = await hear(0, length, useLine);
          // On real talks the filler line now and then makes the model skip a stretch, stop early, or go round in circles.
          // Then the window is heard again without the line, and the better of the two is kept.
          const failed = useLine && (stuck(heard) || firstHole(heard, voiced, length) !== null);
          if (useLine) lineFailed = failed ? lineFailed + 1 : 0;
          if (lineFailed >= 2) { rest = 4; lineFailed = 1; }
          else heard = unstick(heard);
          if (failed) {
            notes.push(stuck(heard) ? 'circles' : 'missed some');
            const again = await hear(0, length, false);
            const better = stuck(heard) ? !stuck(again) || again.length < heard.length : !stuck(again) && unheard(again, voiced) < unheard(heard, voiced);
            notes.push(`unheard ${unheard(heard, voiced).toFixed(1)}s with the line, ${unheard(again, voiced).toFixed(1)}s without: ${better ? 'took the second' : 'kept the first'}`);
            if (better) heard = again;
            heard = unstick(heard);
          }
          // The model also stops early or skips a stretch by itself, with or without the line (seen: 27 seconds of a
          // clear address lost). Then just that stretch is heard on its own and its words are put in.
          for (let tries = 0; tries < 3; tries++) {
            const hole = firstHole(heard, voiced, length);
            if (!hole) break;
            const again = await hear(hole.from, hole.to, false);
            // Round and round on a stretch the model skipped is the model guessing at music (seen: 45 words over closing music).
            if (stuck(again)) { notes.push(`nothing for ${hole.from.toFixed(1)}-${hole.to.toFixed(1)}s, heard again: circles, left out`); break; }
            const found = again.filter(w => w.end <= hole.to + 0.05);
            // A word or two for many seconds of sound is the model guessing at music or noise, not speech it missed.
            const guess = found.length < (hole.to - hole.from) / 4;
            notes.push(`nothing for ${hole.from.toFixed(1)}-${hole.to.toFixed(1)}s, heard again: ${guess ? `only ${found.length}, left out` : `+${found.length}`}`);
            if (guess) break;
            heard = [...heard.slice(0, hole.after), ...found, ...heard.slice(hole.after)];
          }
          if (process.env.STT_DEBUG) console.log(`[stt] ${win.start}-${win.end.toFixed(1)}s words ${heard.length} ${notes.join('; ')}`);
        }
        const placed = heard.map(w => ({ ...w, start: round(w.start + win.start), end: round(w.end + win.start) }));
        words = n === 0 ? placed : joinWindows(words, placed, win.start, windows[n - 1]!.end);
        onProgress((n + 1) / windows.length);
      }
      return { engine: this.id, language: english ? 'en' : config.sttLanguage, words };
    } finally {
      await wav.close();
    }
  },
};

const round = (n: number): number => Math.round(n * 1000) / 1000;
