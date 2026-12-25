import { config } from '../../config';
import { tidyWords } from './tidy';
import type { SttEngine, SttProgress } from './types';
import { readWav } from './wav';

const SAMPLE_RATE = 16000;
const WINDOW = 30, OVERLAP = 5;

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

let loaded: Promise<{ whisper: Whisper; onStep: { current: () => void } }> | null = null;

async function load(onProgress: SttProgress): Promise<{ whisper: Whisper; onStep: { current: () => void } }> {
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
  const onStep = { current: () => {} };
  whisper.model.generate = async args => {
    const { inputs: _inputs, ...kwargs } = args;
    const start = whisper.model._retrieve_init_tokens(whisper.model._prepare_generation_config(null, { ...kwargs }));
    const out = await generate({ ...args, decoder_input_ids: [...prefix, ...start] });
    const tokens = out.sequences.tolist()[0]!.slice(prefix.length).map(Number);
    const times = out.token_timestamps.tolist()[0]!.slice(prefix.length);
    out.sequences = new makeTensor('int64', BigInt64Array.from(tokens.map(BigInt)), [1, tokens.length]);
    out.token_timestamps = new makeTensor('float32', Float32Array.from(times), [1, times.length]);
    onStep.current();
    return out;
  };
  return { whisper, onStep };
}

/** Whisper on this computer, through ONNX. No key, no system installs; the model is fetched once into the models folder. */
export const local: SttEngine = {
  id: 'local-whisper',
  async transcribe(wavFile, onProgress) {
    loaded ??= load(onProgress).catch(err => { loaded = null; throw err; });
    const { whisper, onStep } = await loaded;
    const audio = await readWav(wavFile);
    const seconds = audio.length / SAMPLE_RATE;
    const steps = Math.max(1, Math.ceil((seconds - 2 * OVERLAP) / (WINDOW - 2 * OVERLAP)));
    let step = 0;
    onStep.current = () => onProgress(Math.min(1, ++step / steps));
    const english = config.sttLocalModel.includes('.en');
    const heard = await whisper(audio, {
      return_timestamps: 'word', chunk_length_s: WINDOW, stride_length_s: OVERLAP,
      ...(english ? {} : { language: config.sttLanguage, task: 'transcribe' }),
    });
    const words = tidyWords(heard.chunks.map(c => ({ text: c.text, start: c.timestamp[0], end: c.timestamp[1] })), seconds);
    return { engine: this.id, language: english ? 'en' : config.sttLanguage, words };
  },
};
