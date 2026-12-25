import { isPlainLook, lookNumbers, type LookParams } from '@bmv/shared';

/**
 * Draws the video through the look on one WebGL canvas.
 * The fragment shader below is `gradeWith` from shared/src/look.ts, line for line, and takes its
 * numbers from `lookNumbers`; change the two together. Left of `uSplit` the frame is drawn untouched ("Before").
 */
const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uFrame;
uniform float uSplit;
uniform float uCorrect;
uniform vec3 uGain;
uniform float uBlack;
uniform float uRange;
uniform float uInvGamma;
uniform vec3 uTemp;
uniform float uContrast;
uniform float uSaturation;
uniform float uLift;
uniform float uScale;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec3 c = texture2D(uFrame, vUv).rgb;
  if (vUv.x < uSplit) { gl_FragColor = vec4(c, 1.0); return; }
  if (uCorrect > 0.5) c = pow(clamp((c * uGain - uBlack) * uRange, 0.0, 1.0), vec3(uInvGamma));
  c *= uTemp;
  c = (c - 0.5) * uContrast + 0.5;
  float y = dot(c, LUMA);
  c = y + (c - y) * uSaturation;
  c = uLift + c * uScale;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const UNIFORMS = ['uFrame', 'uSplit', 'uCorrect', 'uGain', 'uBlack', 'uRange', 'uInvGamma', 'uTemp', 'uContrast', 'uSaturation', 'uLift', 'uScale'] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

const RELAY_WIDTH = 1280;
/** Levels (of 255) the two ways may differ at the typical place before the relay is used. */
const RELAY_APART = 6;

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?(cb: () => void): number;
  cancelVideoFrameCallback?(handle: number): void;
};

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'The look shader did not compile');
  return shader;
}

export class LookRenderer {
  private gl: WebGLRenderingContext | null = null;
  private uniforms: Uniforms | null = null;
  private params: LookParams | null = null;
  private split = 0;
  private handle = 0;
  private usesFrames = false;
  private lastTime = -1;
  private dirty = true;
  private stopped = false;
  /**
   * Safari can hand WebGL a video frame with other colours than the ones it shows on screen (seen with WebM; H.264 is
   * within a few levels). The first frame is checked both ways; if they are far apart, frames go through a 2D canvas
   * first, which matches the screen. That path costs about 15 ms a frame, so it is used only when needed.
   */
  private relay: CanvasRenderingContext2D | null = null;
  private checked = false;
  /** Frames drawn since the start. Read by the checks to measure the frame rate. */
  drawn = 0;
  /** Milliseconds the last frame took to upload and draw. */
  lastDrawMs = 0;

  /** Throws when WebGL is not there; the caller then falls back to CSS filters. */
  constructor(private canvas: HTMLCanvasElement, private video: HTMLVideoElement, private onShown: (shown: boolean) => void) {
    this.start();
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.restored);
    for (const e of ['loadeddata', 'seeked'] as const) video.addEventListener(e, this.redraw);
    this.loop();
  }

  private start(): void {
    const gl = (this.canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
      ?? this.canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) throw new Error('WebGL is not available');
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'The look shader did not link');
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    this.uniforms = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)])) as Uniforms;
    gl.uniform1i(this.uniforms.uFrame, 0);
    this.gl = gl;
    this.dirty = true;
  }

  private lost = (e: Event): void => { e.preventDefault(); this.gl = null; this.onShown(false); };
  private restored = (): void => { try { this.start(); } catch { /* stays on the plain video */ } };
  private redraw = (): void => { this.dirty = true; if (!this.usesFrames) return; this.draw(); };

  /** New numbers, or a new place for the before-and-after line (0 for none). Drawn at once. */
  set(params: LookParams, split: number): void {
    this.params = params;
    this.split = split;
    this.dirty = true;
    this.draw();
  }

  /** One callback per new video frame where the browser offers it, else one per screen refresh. */
  private loop(): void {
    const video = this.video as FrameVideo;
    if (video.requestVideoFrameCallback) {
      this.usesFrames = true;
      const next = () => {
        if (this.stopped) return;
        this.dirty = true;
        this.draw();
        this.handle = video.requestVideoFrameCallback!(next);
      };
      this.handle = video.requestVideoFrameCallback(next);
      return;
    }
    const tick = () => {
      if (this.stopped) return;
      if (this.dirty || this.video.currentTime !== this.lastTime) this.draw();
      this.handle = requestAnimationFrame(tick);
    };
    this.handle = requestAnimationFrame(tick);
  }

  /** True when there is something to draw: a look, a correction, or the before-and-after line. */
  private get wanted(): boolean {
    return !!this.params && (!isPlainLook(this.params) || this.split > 0);
  }

  draw(): void {
    const { gl, uniforms: u, video, canvas, params } = this;
    if (!gl || !u || !params || !this.wanted || video.readyState < 2 || !video.videoWidth) {
      if (!this.wanted || !gl) this.onShown(false);
      return;
    }
    const began = performance.now();
    // Through the relay a frame is never larger than the preview can show (1280 px wide), which keeps it quick.
    const scale = this.relay ? Math.min(1, RELAY_WIDTH / video.videoWidth) : 1;
    const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    const n = lookNumbers(params);
    gl.uniform1f(u.uSplit, this.split);
    gl.uniform1f(u.uCorrect, n.correct);
    gl.uniform3f(u.uGain, n.gain[0], n.gain[1], n.gain[2]);
    gl.uniform1f(u.uBlack, n.black);
    gl.uniform1f(u.uRange, n.range);
    gl.uniform1f(u.uInvGamma, n.invGamma);
    gl.uniform3f(u.uTemp, n.temp[0], n.temp[1], n.temp[2]);
    gl.uniform1f(u.uContrast, n.contrast);
    gl.uniform1f(u.uSaturation, n.saturation);
    gl.uniform1f(u.uLift, n.lift);
    gl.uniform1f(u.uScale, n.scale);
    // The relay draws at its own size, so when the check switches it on the frame is drawn again from the top.
    if (!this.checked && this.check(gl, u)) { this.draw(); return; }
    this.upload(gl);
    gl.uniform1f(u.uSplit, this.split);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.lastTime = video.currentTime;
    this.dirty = false;
    this.drawn += 1;
    this.lastDrawMs = performance.now() - began;
    this.onShown(true);
  }

  private upload(gl: WebGLRenderingContext): void {
    const { relay, video } = this;
    if (relay) {
      const { width, height } = this.canvas;
      if (relay.canvas.width !== width || relay.canvas.height !== height) { relay.canvas.width = width; relay.canvas.height = height; }
      relay.drawImage(video, 0, 0, width, height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, relay.canvas);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    }
  }

  /** Once per video: does WebGL get the same colours as the screen? Compared at a few places on the first frame. */
  private check(gl: WebGLRenderingContext, u: Uniforms): boolean {
    this.checked = true;
    try {
      const { video, canvas } = this;
      const w = canvas.width, h = canvas.height;
      const flat = document.createElement('canvas');
      flat.width = w; flat.height = h;
      const ctx = flat.getContext('2d', { willReadFrequently: true });
      if (!ctx) return false;
      ctx.drawImage(video, 0, 0, w, h);
      gl.uniform1f(u.uSplit, 2);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      const px = new Uint8Array(4);
      const apart: number[] = [];
      for (let gy = 0; gy < 6; gy++) for (let gx = 0; gx < 8; gx++) {
        const cx = Math.floor(((gx + 0.5) / 8) * w), cy = Math.floor(((gy + 0.5) / 6) * h);
        gl.readPixels(cx, h - 1 - cy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const d = ctx.getImageData(cx, cy, 1, 1).data;
        apart.push(Math.max(Math.abs(px[0]! - d[0]!), Math.abs(px[1]! - d[1]!), Math.abs(px[2]! - d[2]!)));
      }
      // The middle value, so a few places on hard edges do not decide it.
      apart.sort((a, b) => a - b);
      if (apart[apart.length >> 1]! > RELAY_APART) this.relay = document.createElement('canvas').getContext('2d');
    } catch {
      // Could not compare: frames keep going straight to WebGL.
    }
    return !!this.relay;
  }

  /** True when frames go through a 2D canvas on their way to WebGL. For the checks. */
  get relayed(): boolean { return !!this.relay; }

  /**
   * The colour drawn at a place on the picture (0..1 from the top left), as bytes. For the checks.
   * With `before`, the colour of the frame as it arrived, before the look.
   */
  read(x: number, y: number, before = false): [number, number, number] {
    const { gl, canvas } = this;
    if (!gl || !this.params) return [0, 0, 0];
    const split = this.split;
    if (before) this.split = 2;
    this.draw();
    const px = new Uint8Array(4);
    gl.readPixels(Math.min(canvas.width - 1, Math.floor(x * canvas.width)), Math.min(canvas.height - 1, Math.floor((1 - y) * canvas.height)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    if (before) { this.split = split; this.draw(); }
    return [px[0]!, px[1]!, px[2]!];
  }

  stop(): void {
    this.stopped = true;
    const video = this.video as FrameVideo;
    if (this.usesFrames) video.cancelVideoFrameCallback?.(this.handle); else cancelAnimationFrame(this.handle);
    for (const e of ['loadeddata', 'seeked'] as const) video.removeEventListener(e, this.redraw);
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
  }
}
