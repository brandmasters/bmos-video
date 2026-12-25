/**
 * "Clean voice", as heard in the preview: a gentle chain on the video's own sound.
 * Rumble below the voice is taken off, loud and quiet words are brought closer, and the words get a little more presence.
 * The export does the thorough clean-up; these numbers are here so it can start from the same shape.
 */
export const VOICE_CHAIN = {
  highpass: { frequency: 80, q: 0.7 },
  compressor: { threshold: -20, knee: 10, ratio: 2, attack: 0.01, release: 0.2 },
  presence: { frequency: 3500, gain: 3, q: 0.9 },
  /** The browser's compressor adds its own make-up gain (about 2x with these numbers); this brings quiet speech back to a little above where it was. */
  makeup: 0.63,
} as const;

export interface VoiceChain {
  /** Cross-fades between the cleaned and the original sound. */
  setClean(on: boolean): void;
  clean: boolean;
}

export function buildVoiceChain(ctx: BaseAudioContext, input: AudioNode, output: AudioNode, clean: boolean): VoiceChain {
  const dry = ctx.createGain(), wet = ctx.createGain();
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = VOICE_CHAIN.highpass.frequency;
  highpass.Q.value = VOICE_CHAIN.highpass.q;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = VOICE_CHAIN.compressor.threshold;
  compressor.knee.value = VOICE_CHAIN.compressor.knee;
  compressor.ratio.value = VOICE_CHAIN.compressor.ratio;
  compressor.attack.value = VOICE_CHAIN.compressor.attack;
  compressor.release.value = VOICE_CHAIN.compressor.release;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = VOICE_CHAIN.presence.frequency;
  presence.gain.value = VOICE_CHAIN.presence.gain;
  presence.Q.value = VOICE_CHAIN.presence.q;
  const makeup = ctx.createGain();
  makeup.gain.value = VOICE_CHAIN.makeup;

  input.connect(dry).connect(output);
  input.connect(highpass).connect(compressor).connect(presence).connect(makeup).connect(wet).connect(output);
  dry.gain.value = clean ? 0 : 1;
  wet.gain.value = clean ? 1 : 0;

  const chain: VoiceChain = {
    clean,
    setClean(on) {
      if (on === chain.clean) return;
      chain.clean = on;
      const now = ctx.currentTime;
      dry.gain.setTargetAtTime(on ? 0 : 1, now, 0.02);
      wet.gain.setTargetAtTime(on ? 1 : 0, now, 0.02);
    },
  };
  return chain;
}
