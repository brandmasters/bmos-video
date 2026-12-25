import {
  audioFilePos, clipEnd, duckEnvelope, envelopeAt, fadeAt, projectDurations, sfxLength, sfxRecipe, sourceToOut, speechRegionsOut,
  type AudioClip, type EnvelopePoint, type Project, type SfxId,
} from '@bmv/shared';
import { player } from '../player/player';
import { bufferOf, loadTrack, sfxBuffer } from './buffers';
import { buildVoiceChain, type VoiceChain } from './voice';

/** Music further than this from the video is started again in the right place. */
const DRIFT_HARD = 0.06;
/** Smaller slips are closed by playing a touch faster or slower, which nobody hears. */
const DRIFT_SOFT = 0.012, DRIFT_FINE = 0.004, NUDGE = 0.015;
/** A sound is started this far ahead, so it begins on an exact sample and not "as soon as possible". */
const LEAD = 0.02;
/** How far ahead of its start a clip is handed to the sound card. */
const AHEAD = 0.15;
/** A new voice comes in, and an old one goes out, over this long: no clicks. */
const XFADE = 0.03;
/** The video's time moving by more than this between two frames is a seek, not playback. */
const SEEK_JUMP = 0.3;
/** A video that has been waiting (seeking, loading) this long takes the music down with it. */
const HOLD_MS = 250;

interface MusicVoice {
  key: string;
  src: AudioBufferSourceNode;
  gate: GainNode;
  /** When (context time) the voice starts sounding, and the output time it is at as of `lastCtx`. */
  startCtx: number;
  pos: number;
  lastCtx: number;
  rate: number;
}

interface Chain { fade: GainNode; duck: GainNode; level: GainNode; sent: { fade: number; duck: number; level: number } }

export interface MixerState {
  context: AudioContextState | 'none';
  running: boolean;
  musicVoices: number;
  sfxVoices: number;
  /** Sources started since the page opened: music (first starts and re-starts) and sound effects. */
  musicStarts: number;
  sfxStarts: number;
  resyncs: number;
  /** Seconds the music is ahead of the video (negative: behind), as the mixer reckons it. */
  drift: number;
  duck: number;
  fade: number;
  voice: 'none' | 'cleaned' | 'original';
}

const voiceKey = (c: AudioClip): string => `${c.file}|${c.startOut}|${c.offset ?? 0}|${c.loop ? 1 : 0}`;

/**
 * Plays music and sound effects in step with the video, and the cleaned voice.
 *
 * The video element is the clock. Every frame the video's time is turned into OUTPUT time and each sound is held to it:
 * levels (fade, lowering under speech, volume) are set from that time directly, so they are right through play, pause,
 * seeks and skipped cuts; a music source is nudged or restarted when it slips; a sound effect is started as its moment comes.
 * One music clip has at most one source sounding (two for the 30 ms of a cross-fade).
 */
class Mixer {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private project: Project | null = null;
  private duckOf: { transcript: unknown; cuts: unknown; points: EnvelopePoint[] } | null = null;
  private running = false;
  private raf = 0;
  private voices = new Map<string, MusicVoice>();
  private chains = new Map<string, Chain>();
  private fired = new Set<string>();
  private effects = new Set<AudioBufferSourceNode>();
  private lastOut = -1;
  private heldSince: number | null = null;
  private voiceChains = new WeakMap<HTMLMediaElement, VoiceChain>();
  private listen: 'cleaned' | 'original' = 'cleaned';
  private tap: AnalyserNode | null = null;
  private stats = { musicStarts: 0, sfxStarts: 0, resyncs: 0, drift: 0, duck: 1, fade: 0 };

  /** Follows the player. Returns a function that lets go. */
  mount(): () => void {
    const stop = player.subscribe(() => this.follow());
    // Safari (and Chrome) only let sound start from a click or a key: wake the context on the first of either.
    const wake = () => { if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {}); };
    document.addEventListener('pointerdown', wake, true);
    document.addEventListener('keydown', wake, true);
    return () => {
      stop();
      document.removeEventListener('pointerdown', wake, true);
      document.removeEventListener('keydown', wake, true);
      this.stop();
      this.project = null;
    };
  }

  setProject(p: Project): void {
    this.project = p;
    for (const c of p.audio) if (c.kind === 'music' && c.file && !bufferOf(c.file)) void loadTrack(c.file);
    this.applyVoice();
    if (this.running) this.frame();
  }

  /** Voice step: hear the cleaned sound or the original. Not kept in the document. */
  setListen(which: 'cleaned' | 'original'): void {
    this.listen = which;
    this.applyVoice();
  }

  /** Call from a click or a key press: makes the sound card ready, which browsers only allow then. */
  wake(): void { this.context(); }

  /** Plays one sound effect now, to hear it (from a click). */
  audition(id: SfxId, volume = 0.7): void {
    const ctx = this.context();
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = sfxBuffer(id);
    gain.gain.value = volume;
    src.connect(gain).connect(this.bus!);
    src.start(ctx.currentTime + LEAD);
    this.keepEffect(src, gain);
  }

  state(): MixerState {
    const v = player.element;
    const chain = v ? this.voiceChains.get(v) : undefined;
    return {
      context: this.ctx?.state ?? 'none', running: this.running, musicVoices: this.voices.size, sfxVoices: this.effects.size,
      ...this.stats, voice: chain ? (chain.clean ? 'cleaned' : 'original') : 'none',
    };
  }

  /**
   * For measuring: the latest sample of the music as it leaves its source, before any level is applied.
   * With a track whose samples rise steadily with time, this says exactly where in the file the sound card is.
   */
  tapSample(): { value: number; contextTime: number } | null {
    if (!this.ctx) return null;
    if (!this.tap) {
      this.tap = this.ctx.createAnalyser();
      this.tap.fftSize = 256;
      const silent = this.ctx.createGain();
      silent.gain.value = 0;
      this.tap.connect(silent).connect(this.ctx.destination);
      for (const voice of this.voices.values()) voice.src.connect(this.tap);
    }
    const data = new Float32Array(this.tap.fftSize);
    this.tap.getFloatTimeDomainData(data);
    return { value: data[data.length - 1]!, contextTime: this.ctx.currentTime };
  }

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.bus = this.ctx.createGain();
      this.bus.connect(this.ctx.destination);
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private follow(): void {
    if (player.playing && !this.running) this.start();
    else if (!player.playing && this.running) this.stop();
  }

  private start(): void {
    const p = this.project;
    if (!p) return;
    // Nothing to play and no voice to clean: leave the sound card alone.
    if (!p.audio.length && !p.voice.clean && !this.ctx) return;
    this.context();
    this.running = true;
    this.lastOut = -1;
    this.heldSince = null;
    this.fired.clear();
    this.applyVoice();
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame(); };
    this.raf = requestAnimationFrame(loop);
    this.frame();
  }

  private stop(): void {
    cancelAnimationFrame(this.raf);
    this.running = false;
    for (const id of [...this.voices.keys()]) this.endVoice(id);
    for (const src of this.effects) { try { src.stop((this.ctx?.currentTime ?? 0) + XFADE); } catch { /* already over */ } }
    this.stats.drift = 0;
  }

  /** The video's sound goes through the clean-up chain once "Clean voice" has been on; after that the switch only cross-fades. */
  private applyVoice(): void {
    const v = player.element, p = this.project;
    if (!v || !p) return;
    let chain = this.voiceChains.get(v);
    if (!chain) {
      // The chain is only put in while the context is awake: a sleeping context would silence the video.
      if (!p.voice.clean || !this.ctx || this.ctx.state !== 'running') {
        if (p.voice.clean && this.ctx) void this.ctx.resume().then(() => this.applyVoice()).catch(() => {});
        return;
      }
      try {
        chain = buildVoiceChain(this.ctx, this.ctx.createMediaElementSource(v), this.ctx.destination, true);
        this.voiceChains.set(v, chain);
      } catch {
        return;
      }
    }
    chain.setClean(p.voice.clean && this.listen === 'cleaned');
  }

  private duckPoints(p: Project): EnvelopePoint[] {
    if (!this.duckOf || this.duckOf.transcript !== p.transcript || this.duckOf.cuts !== p.cuts) {
      this.duckOf = { transcript: p.transcript, cuts: p.cuts, points: duckEnvelope(speechRegionsOut(p)) };
    }
    return this.duckOf.points;
  }

  private chain(clip: AudioClip, levels: { fade: number; duck: number; level: number }): Chain {
    const ctx = this.ctx!;
    let chain = this.chains.get(clip.id);
    if (!chain) {
      chain = { fade: ctx.createGain(), duck: ctx.createGain(), level: ctx.createGain(), sent: { ...levels } };
      chain.fade.gain.value = levels.fade;
      chain.duck.gain.value = levels.duck;
      chain.level.gain.value = levels.level;
      chain.fade.connect(chain.duck).connect(chain.level).connect(this.bus!);
      this.chains.set(clip.id, chain);
      return chain;
    }
    const now = ctx.currentTime;
    const aim = (param: AudioParam, key: 'fade' | 'duck' | 'level', smooth: number) => {
      if (Math.abs(levels[key] - chain!.sent[key]) < 0.002) return;
      param.setTargetAtTime(levels[key], now, smooth);
      chain!.sent[key] = levels[key];
    };
    aim(chain.fade.gain, 'fade', 0.008);
    aim(chain.duck.gain, 'duck', 0.015);
    aim(chain.level.gain, 'level', 0.02);
    return chain;
  }

  private startVoice(clip: AudioClip, buffer: AudioBuffer, chain: Chain, tOut: number, out: number): void {
    const ctx = this.ctx!, now = ctx.currentTime;
    const at = Math.max(tOut + LEAD, clip.startOut);
    const pos = audioFilePos({ ...clip, duration: buffer.duration }, at, out);
    if (pos === null) return;
    const when = now + (at - tOut);
    const src = ctx.createBufferSource(), gate = ctx.createGain();
    src.buffer = buffer;
    src.loop = !!clip.loop;
    gate.gain.setValueAtTime(0, when);
    gate.gain.linearRampToValueAtTime(1, when + XFADE);
    src.connect(gate).connect(chain.fade);
    if (this.tap) src.connect(this.tap);
    src.onended = () => { src.disconnect(); gate.disconnect(); };
    src.start(when, pos);
    this.voices.set(clip.id, { key: voiceKey(clip), src, gate, startCtx: when, pos: at, lastCtx: now, rate: 1 });
    this.stats.musicStarts++;
  }

  private endVoice(id: string): void {
    const voice = this.voices.get(id), ctx = this.ctx;
    if (!voice || !ctx) return;
    this.voices.delete(id);
    const now = ctx.currentTime;
    voice.gate.gain.cancelScheduledValues(now);
    voice.gate.gain.setTargetAtTime(0, now, XFADE / 4);
    try { voice.src.stop(now + XFADE * 2); } catch { /* already over */ }
  }

  private keepEffect(src: AudioBufferSourceNode, gain: GainNode): void {
    this.effects.add(src);
    src.onended = () => { this.effects.delete(src); src.disconnect(); gain.disconnect(); };
  }

  private frame(): void {
    const v = player.element, p = this.project, ctx = this.ctx;
    if (!player.playing || !v) { if (this.running) this.stop(); return; }
    if (!p || !ctx) return;
    const { source, out } = projectDurations(p);
    const now = ctx.currentTime;
    const tOut = sourceToOut(v.currentTime, p.cuts, source);

    // A seek: sound effects in the air are dropped, and each one may sound again when its moment comes.
    if (this.lastOut >= 0 && (tOut < this.lastOut - 0.05 || tOut > this.lastOut + SEEK_JUMP)) {
      for (const src of this.effects) { try { src.stop(now + XFADE); } catch { /* already over */ } }
      this.fired.clear();
    }
    this.lastOut = tOut;

    // While the video is waiting (a seek, or loading) its time says nothing about how far the sound should be.
    if (v.seeking || v.readyState < 3) {
      this.heldSince ??= performance.now();
      if (performance.now() - this.heldSince > HOLD_MS) for (const id of [...this.voices.keys()]) this.endVoice(id);
      return;
    }
    this.heldSince = null;

    const duck = this.duckPoints(p);
    const live = new Set<string>();
    for (const clip of p.audio) {
      if (clip.kind !== 'music') continue;
      live.add(clip.id);
      const buffer = bufferOf(clip.file);
      if (!buffer) continue;
      const levels = { fade: fadeAt(clip, tOut, out), duck: clip.duck ? envelopeAt(duck, tOut) : 1, level: clip.volume };
      const chain = this.chain(clip, levels);
      this.stats.duck = levels.duck;
      this.stats.fade = levels.fade;

      let voice = this.voices.get(clip.id);
      const want = tOut >= clip.startOut - AHEAD && tOut < clipEnd(clip, out);
      if (voice && (!want || voice.key !== voiceKey(clip))) { this.endVoice(clip.id); voice = undefined; }
      if (!want) continue;
      if (!voice) { this.startVoice(clip, buffer, chain, tOut, out); continue; }

      if (now > voice.startCtx) voice.pos += (now - Math.max(voice.lastCtx, voice.startCtx)) * voice.rate;
      voice.lastCtx = now;
      // Before it starts, a voice is judged by when it is due; after, by where it is.
      const drift = now > voice.startCtx ? voice.pos - tOut : (voice.pos - tOut) - (voice.startCtx - now);
      this.stats.drift = drift;
      if (Math.abs(drift) > DRIFT_HARD) {
        this.stats.resyncs++;
        this.endVoice(clip.id);
        this.startVoice(clip, buffer, chain, tOut, out);
      } else if (now > voice.startCtx) {
        const rate = Math.abs(drift) > DRIFT_SOFT ? 1 - Math.sign(drift) * NUDGE : Math.abs(drift) < DRIFT_FINE ? 1 : voice.rate;
        if (rate !== voice.rate) { voice.src.playbackRate.setValueAtTime(rate, now); voice.rate = rate; }
      }
    }
    for (const id of [...this.voices.keys()]) if (!live.has(id)) this.endVoice(id);
    for (const [id, chain] of this.chains) if (!live.has(id)) { chain.level.disconnect(); this.chains.delete(id); }

    for (const clip of p.audio) {
      if (clip.kind !== 'sfx' || this.fired.has(clip.id)) continue;
      const recipe = sfxRecipe(clip.sfx);
      if (!recipe || tOut < clip.startOut - AHEAD || tOut >= clip.startOut + sfxLength(clip) - LEAD * 2) continue;
      this.fired.add(clip.id);
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = sfxBuffer(recipe.id);
      gain.gain.value = clip.volume;
      src.connect(gain).connect(this.bus!);
      const wait = clip.startOut - tOut;
      if (wait >= LEAD) src.start(now + wait);
      else src.start(now + LEAD, LEAD - wait);
      this.keepEffect(src, gain);
      this.stats.sfxStarts++;
    }
  }
}

export const mixer = new Mixer();
