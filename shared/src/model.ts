/**
 * The project document. One JSON object describes everything done to a video.
 * Nothing is ever destroyed: a cut is a range of SOURCE time that is skipped.
 * The preview (browser) and the export (ffmpeg) both read this same document.
 *
 * All times are seconds of SOURCE time unless a name says "out" (output time, after cuts).
 */

export type Id = string;

export interface Media {
  id: Id;
  /** Original file name as uploaded. */
  name: string;
  /** Paths relative to the media folder. */
  file: string;
  /** Small H.264/AAC copy the browser plays (max 720p). */
  proxy: string;
  /** JSON: { perSecond: number, peaks: number[] } with peaks 0..1. */
  waveform: string;
  /** Sprite of thumbnails: one tile per `thumbEvery` seconds, `thumbCols` across, each `thumbW`x`thumbH`. */
  thumbs: string;
  thumbEvery: number;
  thumbCols: number;
  thumbW: number;
  thumbH: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  bytes: number;
}

export type WordKind = 'word' | 'filler';

export interface Word {
  id: Id;
  text: string;
  start: number;
  end: number;
  kind: WordKind;
  /** Paragraph index; a new paragraph starts after a long pause or a speaker change. */
  para: number;
  speaker?: string;
  /** Language tag when known, e.g. "en", "hi". Used for mixed-speech captions. */
  lang?: string;
  confidence?: number;
}

/** A pause between words, long enough to show and to shorten. */
export interface Silence {
  id: Id;
  start: number;
  end: number;
}

export interface Transcript {
  /** Which engine made it: "local-whisper", "sarvam", "elevenlabs", "sample". */
  engine: string;
  language: string;
  words: Word[];
  silences: Silence[];
}

export type CutReason = 'manual' | 'filler' | 'silence' | 'retake' | 'trim';

export interface Cut {
  id: Id;
  start: number;
  end: number;
  reason: CutReason;
  /** Who made it. Shown in the step rail ("Done by the workflow" / "Changed by you"). */
  by: 'you' | 'workflow';
  /** Words this cut removes, when it came from the script. */
  wordIds?: Id[];
  /** Silence this cut shortens, when reason is "silence". */
  silenceId?: Id;
  /** Take group this cut belongs to, when reason is "retake". */
  takeGroupId?: Id;
}

export interface Take {
  id: Id;
  start: number;
  end: number;
  wordIds: Id[];
  /** 0..1, higher is better. */
  score: number;
  /** Plain words: "Stumbles on 'for'", "Trails off at the end", "Clean and finished". */
  note: string;
}

export interface TakeGroup {
  id: Id;
  takes: Take[];
  keptTakeId: Id;
}

export type CaptionStyleId = 'clean-line' | 'word-by-word' | 'bold-pop';

export interface CaptionLine {
  id: Id;
  start: number;
  end: number;
  text: string;
  /** Words of the source speech this line covers. */
  wordIds: Id[];
  /** True when the user edited the text by hand; re-flowing must not overwrite it. */
  edited?: boolean;
}

export interface Captions {
  on: boolean;
  style: CaptionStyleId;
  /** Caption language, e.g. "en". "source" means as spoken. */
  language: string;
  lines: CaptionLine[];
}

export type GraphicKind = 'intro' | 'title' | 'logo';

export interface Graphic {
  id: Id;
  kind: GraphicKind;
  /** OUTPUT time: graphics sit on the finished cut. */
  startOut: number;
  endOut: number;
  text?: string;
  sub?: string;
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
}

export interface AudioClip {
  id: Id;
  kind: 'music' | 'sfx';
  name: string;
  file?: string;
  startOut: number;
  endOut: number;
  /** 0..1 */
  volume: number;
  /** Music only: lower under speech. */
  duck?: boolean;
  /** Seconds the sound takes to come up at its start, and to go down at its end. */
  fadeIn?: number;
  fadeOut?: number;
  /** Seconds into the file where the clip begins (the start was trimmed). */
  offset?: number;
  /** Music only: when the file is shorter than the clip, it starts again from its beginning. */
  loop?: boolean;
  /** Length of the file in seconds, when known. */
  duration?: number;
  /** Sound effects only: which built-in effect this is (`SfxId` in `sfx.ts`). */
  sfx?: string;
}

export interface Look {
  /** Fix exposure and white balance before the look. */
  correct: boolean;
  /** Look id: built-in ("clean-daylight", "warm-studio", "soft-film", "cool-boardroom") or a saved look id. "none" for no look. */
  lookId: string;
  /** 0..1 strength of the look. */
  strength: number;
  /** Fine-tune, each -1..1. */
  warmth: number;
  contrast: number;
  saturation: number;
  /** The numbers "Correct the footage" measured for this video. Used only while `correct` is true. See `look.ts`. */
  correction?: Correction;
}

/**
 * One-click correction, measured once per video (`measureCorrection` in `look.ts`) and kept here,
 * so the preview and the export apply the very same numbers.
 */
export interface Correction {
  /** Input level that becomes black, 0..1. */
  black: number;
  /** Input level that becomes white, 0..1. */
  white: number;
  /** Midtone lift: out = in ^ (1 / gamma). Above 1 is brighter. */
  gamma: number;
  /** White balance: each channel is multiplied by its gain before the levels. */
  rGain: number;
  gGain: number;
  bGain: number;
}

/** The team's brand kit, kept in the library. */
export interface Brand {
  /** The logo as a data URL (PNG). Without one, the built-in flower is used. */
  logo?: string;
  name?: string;
  colour?: string;
}

export interface SavedLook {
  id: Id;
  name: string;
  /** Who saved it. */
  by: string;
  warmth: number;
  contrast: number;
  saturation: number;
  /** Optional tint and lift for a filmic feel, -1..1. */
  tint: number;
  fade: number;
  builtIn?: boolean;
}

export const STEP_KEYS = ['cut', 'voice', 'colour', 'graphics', 'captions', 'music', 'export', 'approval', 'schedule', 'repurpose'] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** done = the workflow did it; changed = you changed it; review = worth a look; needs-you = waiting for a person; waiting = not reached yet; off = switched off in the workflow. */
export type StepStatus = 'done' | 'changed' | 'review' | 'needs-you' | 'waiting' | 'off' | 'working' | 'failed';

export interface StepState {
  key: StepKey;
  status: StepStatus;
  /** Short line under the step name: "42s removed", "Warm studio". */
  summary: string;
}

export type ProjectStatus = 'importing' | 'editing-itself' | 'needs-you' | 'scheduled' | 'posted' | 'draft' | 'failed';

/** One finished file. There is at most one per shape. */
export interface ExportFile {
  /** Relative path in the media folder. */
  file: string;
  renderedAt: string;
  /** Short side in pixels: 720, 1080 or 2160. */
  height?: number;
}

export interface ExportSettings {
  /** "16:9" | "9:16" | "1:1" | "source" */
  aspect: string;
  height: number;
  /** Relative path of the last rendered file, when there is one. */
  file?: string;
  renderedAt?: string;
  /** Tall and square: where the kept part of the picture sits, 0 (left or top edge) to 1 (right or bottom edge). 0.5, the middle, when missing. See `cropRect` in `publish.ts`. */
  cropX?: number;
  cropY?: number;
  /** "Keep the face centred". Until faces are followed, on means the middle of the picture and `cropX`/`cropY` are not used. */
  followFace?: boolean;
  /** The finished file for each shape that was made, keyed "16:9" | "9:16" | "1:1". Written by the server. */
  files?: Record<string, ExportFile>;
}

/** One thing the approver asked to change, pinned to a moment of the finished video when they chose to. */
export interface ApprovalNote {
  id: Id;
  text: string;
  /** OUTPUT time in seconds. Missing when the note is about the whole video. */
  tOut?: number;
}

export interface Approval {
  approver: string;
  state: 'not-sent' | 'sent' | 'approved' | 'changes-asked';
  note?: string;
  /** When the state last changed. */
  at?: string;
  /** Where the request goes: 'editor' | 'slack' | 'email' (`APPROVAL_PLACES`). */
  via?: string;
  /** The secret part of the approval page's address. Written by the server when the request is sent. */
  token?: string;
  sentAt?: string;
  /** What the approver asked to change. Written by the server. */
  notes?: ApprovalNote[];
  /** Whether the request really reached the place it was sent to. Written by the server on every send. */
  delivery?: ApprovalDelivery;
}

/** What became of one request for a yes. `sent: false` means nobody was told: the link has to be passed on by hand. */
export interface ApprovalDelivery {
  /** True only when the outside place (Slack) took the message. */
  sent: boolean;
  /** Where it was meant to go: 'editor' | 'slack' | 'email'. */
  via: string;
  /** Not sent: the plain reason, one or two sentences. */
  note?: string;
  /** The approver's page, as people outside this computer reach it. */
  link: string;
}

/** One channel's post. Written by the server. */
export interface SchedulePost {
  channel: string;
  state: 'scheduled' | 'posted' | 'failed';
  /** ISO time it is due, or was posted. */
  at?: string;
  /** Failed: the plain reason, one sentence. */
  error?: string;
  /** Failed: what puts it right. connect = the channel needs connecting; export = the finished video is missing; retry = try the same post again. */
  fix?: 'connect' | 'export' | 'retry';
  /** Posted: where it can be seen. */
  url?: string;
}

export interface Schedule {
  channel: string;
  /** ISO time. Written by the server when the video is approved. */
  at?: string;
  state: 'none' | 'scheduled' | 'posted' | 'failed';
  /** Every channel it posts to. When missing, `channel` alone. */
  channels?: string[];
  /** 'approved' = as soon as it is approved; 'weekly' = the next `day` at `time`. */
  when?: 'approved' | 'weekly';
  /** 'mon'..'sun' */
  day?: string;
  /** 'HH:MM' */
  time?: string;
  /** The words that go with the post. Drafted from the transcript (`draftPostText`) until someone types their own. */
  title?: string;
  description?: string;
  /** One entry per channel once the video is approved. Written by the server. */
  posts?: SchedulePost[];
}

export interface Project {
  version: 1;
  id: Id;
  title: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  workflowId?: Id;
  /** A version made by Repurpose: the project it was made from. It shares that project's `media`. */
  parentId?: Id;
  /** A version made by Repurpose: the channel it is for, e.g. "Reels 9:16". */
  channel?: string;
  speaker: { name: string; role?: string };
  media: Media | null;
  transcript: Transcript | null;
  cuts: Cut[];
  /** Places where the user split the video on the timeline (source time). A split removes nothing; it only divides a kept stretch so one part can be selected, cut or trimmed. */
  splits?: number[];
  takeGroups: TakeGroup[];
  voice: { clean: boolean };
  look: Look;
  captions: Captions;
  graphics: Graphic[];
  audio: AudioClip[];
  export: ExportSettings;
  approval: Approval;
  schedule: Schedule;
  steps: StepState[];
}

export interface WorkflowStep {
  key: StepKey;
  on: boolean;
  /** The choice made in this step: look id, caption style, music style, approver, channel... */
  choice: Record<string, string | number | boolean>;
}

export interface Workflow {
  id: Id;
  name: string;
  steps: WorkflowStep[];
  usedOn: number;
}

/** A background job on the server (import, transcribe, export). */
export interface Job {
  id: Id;
  projectId: Id;
  kind: 'import' | 'transcribe' | 'export' | 'workflow';
  state: 'queued' | 'running' | 'done' | 'failed';
  /** 0..1 */
  progress: number;
  /** Plain words: "Making a light copy", "Listening to the speech". */
  label: string;
  error?: string;
  /** Export jobs: the shape being made. */
  aspect?: string;
}

/** A workflow step changed on a video: sent live while a video edits itself (`event: step`). */
export interface StepEvent {
  projectId: Id;
  key: StepKey;
  status: StepStatus;
  summary: string;
}
