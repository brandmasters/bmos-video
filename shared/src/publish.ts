/**
 * Getting a finished video out: its shape and framing, what was done to it in plain words, the request for a yes,
 * when and where it posts, and the versions made for other channels.
 *
 * The web app shows these; the server uses the same ones when it renders, sends, schedules and posts,
 * so what the screen says is what happens. Everything here is pure: a time is always passed in, never read.
 */
import { musicClip, sfxClips } from './audio';
import { findLook } from './look';
import type { ApprovalNote, Media, Project, ProjectStatus, SavedLook, Schedule, StepKey, StepState } from './model';
import { clock, projectDurations, removedWordIds } from './time';
import { CAPTION_LANGUAGES, CAPTION_STYLE_NAMES, EXPORT_SHAPES, EXPORT_SIZES, listWords, WEEK_DAYS } from './workflow';

// ---------- shape and framing ----------

/** The three shapes a video can be made in. A project whose `export.aspect` is 'source' is made in the nearest one. */
export const SHAPES = ['16:9', '9:16', '1:1'] as const;
export type Shape = (typeof SHAPES)[number];
const RATIO: Record<Shape, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 };

export const shapeRatio = (shape: Shape): number => RATIO[shape];
export const shapeName = (shape: string): string => EXPORT_SHAPES.find(s => s.id === shape)?.name ?? shape;
export const sizeName = (height: number): string => EXPORT_SIZES.find(s => s.id === height)?.name ?? `${height}p`;

/** The shape the project is set to: its own choice, or for 'source' the one nearest to the recording. */
export function exportShape(p: Pick<Project, 'export' | 'media'>): Shape {
  const asked = SHAPES.find(s => s === p.export.aspect);
  if (asked) return asked;
  const ratio = p.media ? p.media.width / Math.max(1, p.media.height) : RATIO['16:9'];
  return [...SHAPES].sort((a, b) => Math.abs(Math.log(RATIO[a] / ratio)) - Math.abs(Math.log(RATIO[b] / ratio)))[0]!;
}

export interface Rect { x: number; y: number; w: number; h: number }

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/**
 * The part of the recording that is kept for a shape, in source pixels: as large as fits, never stretched.
 * `cropX` and `cropY` say where it sits along whichever side has room: 0 one edge, 1 the other, 0.5 the middle.
 */
export function cropRect(srcW: number, srcH: number, ratio: number, cropX = 0.5, cropY = 0.5): Rect {
  const wide = srcW / srcH > ratio;
  const w = wide ? srcH * ratio : srcW;
  const h = wide ? srcH : srcW / ratio;
  return { x: (srcW - w) * clamp01(cropX), y: (srcH - h) * clamp01(cropY), w, h };
}

/** Where the picture sits for this project: its own position, or the middle while "Keep the face centred" is on. */
export function cropPosition(p: Pick<Project, 'export'>): { x: number; y: number } {
  if (p.export.followFace) return { x: 0.5, y: 0.5 };
  return { x: clamp01(p.export.cropX ?? 0.5), y: clamp01(p.export.cropY ?? 0.5) };
}

/** The kept part of the recording for a shape, with the project's own framing. */
export function exportCrop(p: Pick<Project, 'export' | 'media'>, shape: Shape): Rect | null {
  if (!p.media) return null;
  const at = cropPosition(p);
  return cropRect(p.media.width, p.media.height, RATIO[shape], at.x, at.y);
}

/** Which way the picture can be moved for this shape: 'x' (room left and right), 'y' (room above and below), or null (it fits as it is). */
export function cropAxis(media: Pick<Media, 'width' | 'height'>, shape: Shape): 'x' | 'y' | null {
  const src = media.width / media.height, ratio = RATIO[shape];
  if (Math.abs(src / ratio - 1) < 0.01) return null;
  return src > ratio ? 'x' : 'y';
}

/** The nearest of the three shapes to the recording itself. Captions and graphics over the uncropped picture are laid out for it. */
export const recordedShape = (media: Pick<Media, 'width' | 'height'> | null): Shape => exportShape({ media: media as Media | null, export: { aspect: 'source', height: 1080 } });

/**
 * Which way the picture can be moved for the project's own choice of shape. "As recorded" (`aspect: 'source'`) keeps
 * the whole frame, so there is nothing to move, whatever the recording's proportions.
 */
export function framingAxis(p: Pick<Project, 'export' | 'media'>): 'x' | 'y' | null {
  if (!p.media || p.export.aspect === 'source') return null;
  return cropAxis(p.media, exportShape(p));
}

/** The finished file's size in pixels. `height` is the short side, as in "1080p": wide 1920x1080, tall 1080x1920, square 1080x1080. */
export function exportSize(shape: Shape, height: number): { width: number; height: number } {
  const even = (n: number) => Math.round(n / 2) * 2;
  const ratio = RATIO[shape];
  return ratio >= 1 ? { width: even(height * ratio), height } : { width: height, height: even(height / ratio) };
}

/** 720p and 1080p can always be made. 4K only when the kept part of the recording is itself that large. */
export function exportSizeAllowed(media: Pick<Media, 'width' | 'height'> | null, shape: Shape, height: number): boolean {
  if (height <= 1080) return true;
  if (!media) return false;
  const kept = cropRect(media.width, media.height, RATIO[shape]);
  return Math.min(kept.w, kept.h) >= height * 0.98;
}

// ---------- what was done ----------

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const secondsWords = (s: number): string => (s < 120 ? plural(Math.round(s), 'second') : clock(s));
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface DoneLine {
  key: StepKey;
  text: string;
  /** Whose work it is: the workflow's, or changed by a person afterwards. */
  by: 'workflow' | 'you';
}

/** What was done to the video, one plain line for each of the seven editing steps. Shown to whoever gives the yes. */
export function whatWasDone(p: Project, ctx: { looks?: SavedLook[] } = {}): DoneLine[] {
  const { removed, out } = projectDurations(p);
  const changed = (key: StepKey) => p.steps.find(s => s.key === key)?.status === 'changed';
  const by = (key: StepKey): DoneLine['by'] => (changed(key) || (key === 'cut' && p.cuts.some(c => c.by === 'you')) ? 'you' : 'workflow');

  const of = (reason: string) => p.cuts.filter(c => c.reason === reason);
  const fillers = of('filler').reduce((n, c) => n + Math.max(1, c.wordIds?.length ?? 1), 0);
  const retakes = of('retake').length;
  const byHand = of('manual').length + of('trim').length;
  const kinds = [
    fillers && plural(fillers, 'filler'), of('silence').length && plural(of('silence').length, 'silence'),
    retakes && plural(retakes, 'retake'), byHand && `${plural(byHand, 'cut')} by hand`,
  ].filter((x): x is string => !!x);
  const cut = p.cuts.length ? `${secondsWords(removed)} removed: ${kinds.join(', ')}` : 'Nothing removed';

  const look = findLook(p.look.lookId, ctx.looks ?? []);
  const colour = look ? (p.look.correct ? `Corrected, then ${look.name}` : look.name) : p.look.correct ? 'Corrected' : 'As recorded';

  const kindsOn = new Set(p.graphics.map(g => g.kind));
  const graphics = [kindsOn.has('intro') && 'brand intro', kindsOn.has('title') && 'name title', kindsOn.has('logo') && 'logo'].filter((x): x is string => !!x);

  const language = p.captions.language === 'source' ? 'As spoken' : CAPTION_LANGUAGES.find(l => l.id === p.captions.language)?.name ?? 'English';
  const music = musicClip(p), effects = sfxClips(p).length;
  const sound = [music && `${music.name}${music.duck ? ', lowered under speech' : ''}`, effects && plural(effects, 'sound effect')].filter((x): x is string => !!x);

  const shape = exportShape(p);
  const file = p.export.files?.[shape];
  const made = file ?? (p.export.file ? { height: p.export.height } : null);

  return [
    { key: 'cut', text: cut, by: by('cut') },
    { key: 'voice', text: p.voice.clean ? 'Cleaned and evened' : 'As recorded', by: by('voice') },
    { key: 'colour', text: colour, by: by('colour') },
    { key: 'graphics', text: graphics.length ? capital(graphics.join(', ')) : 'None', by: by('graphics') },
    { key: 'captions', text: p.captions.on ? `${language}, ${CAPTION_STYLE_NAMES[p.captions.style]}` : 'Off', by: by('captions') },
    { key: 'music', text: sound.length ? sound.join(', ') : 'No music', by: by('music') },
    { key: 'export', text: made ? `${shapeName(shape)}, ${sizeName(made.height ?? p.export.height)}, ${clock(out)}` : 'Not made yet', by: by('export') },
  ];
}

// ---------- the words that go with the post ----------

/**
 * A first draft from what is said in the finished cut: the first sentence as the title, the first paragraph as the description.
 * Fillers and everything that was cut are left out.
 */
export function draftPostText(p: Project): { title: string; description: string } {
  const words = p.transcript?.words ?? [];
  const gone = removedWordIds(words, p.cuts, p.media?.duration ?? 0);
  const kept = words.filter(w => w.kind !== 'filler' && !gone.has(w.id));
  if (!kept.length) return { title: p.title, description: '' };
  const first = kept.filter(w => w.para === kept[0]!.para);
  const end = first.findIndex(w => /[.?]["”’)]?$/.test(w.text));
  const sentence = (end >= 0 ? first.slice(0, end + 1) : first).map(w => w.text).join(' ');
  return { title: capital(sentence.replace(/[.,;:]+$/, '')), description: capital(first.map(w => w.text).join(' ')) };
}

/** The post's title and description: what was typed, or the draft. */
export function postText(p: Project): { title: string; description: string } {
  const draft = draftPostText(p);
  return { title: p.schedule.title ?? draft.title, description: p.schedule.description ?? draft.description };
}

// ---------- when and where ----------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_IDS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const dayName = (date: Date): string => WEEK_DAYS.find(d => d.id === DAY_IDS[date.getDay()])!.name;
const hhmm = (date: Date): string => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;

/** "Tuesday 29 December, 9:00" */
export const whenLong = (date: Date): string => `${dayName(date)} ${date.getDate()} ${MONTHS[date.getMonth()]}, ${hhmm(date)}`;
/** "Tuesday 9:00" */
export const whenDay = (date: Date): string => `${dayName(date)} ${hhmm(date)}`;
/** "Tue 9:00" */
export const whenShort = (date: Date): string => `${dayName(date).slice(0, 3)} ${hhmm(date)}`;

/** The next time it is `day` ('mon'..'sun') at `time` ('HH:MM'), strictly after `now`, on the clock of whoever asks. */
export function nextSlot(now: Date, day: string, time: string): Date {
  const [h, m] = (/^(\d{1,2}):(\d{2})$/.exec(time) ?? ['', '9', '00']).slice(1).map(Number) as [number, number];
  const want = Math.max(0, DAY_IDS.indexOf(day));
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  at.setDate(at.getDate() + ((want - now.getDay() + 7) % 7));
  if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 7);
  return at;
}

/** Every channel the video posts to. */
export function scheduleChannels(s: Schedule): string[] {
  const list = s.channels?.length ? s.channels : s.channel ? [s.channel] : [];
  return [...new Set(list.map(c => c.trim()).filter(Boolean))];
}

/** When it would post if it were approved at `now`: the next weekly slot, or `null` for "as soon as it is approved". */
export function plannedTime(s: Schedule, now: Date): Date | null {
  return s.when === 'weekly' ? nextSlot(now, s.day ?? 'tue', s.time ?? '09:00') : null;
}

export interface PlannedPost { channel: string; state: 'waiting' | 'scheduled' | 'posted' | 'failed'; at: string | null; error?: string; fix?: 'connect' | 'export' | 'retry'; url?: string }

/**
 * What goes where and when. Before approval: one line per chosen channel with the time it would get.
 * After: the server's own record of each post.
 */
export function postPlan(p: Pick<Project, 'schedule'>, now: Date): PlannedPost[] {
  const s = p.schedule;
  if (s.state !== 'none' && s.posts?.length) return s.posts.map(post => ({ ...post, at: post.at ?? s.at ?? null }));
  const at = s.state !== 'none' && s.at ? s.at : plannedTime(s, now)?.toISOString() ?? null;
  return scheduleChannels(s).map(channel => ({ channel, state: s.state === 'none' ? 'waiting' : s.state, at }));
}

/** "LinkedIn on Tuesday 9:00", "LinkedIn and YouTube as soon as it is approved", or "" when nowhere is chosen. */
export function postPlanWords(p: Pick<Project, 'schedule'>, now: Date): string {
  const plan = postPlan(p, now);
  if (!plan.length) return '';
  const at = plan[0]!.at;
  return `${listWords(plan.map(x => x.channel))} ${at ? `on ${whenDay(new Date(at))}` : 'as soon as it is approved'}`;
}

/** The schedule as the workflow sets it on a new video. */
export function scheduleFromChoice(choice: Record<string, string | number | boolean>): Pick<Schedule, 'channel' | 'channels' | 'when' | 'day' | 'time'> {
  const channel = typeof choice.channel === 'string' ? choice.channel.trim() : '';
  return {
    channel, channels: channel ? [channel] : [], when: choice.when === 'weekly' ? 'weekly' : 'approved',
    day: typeof choice.day === 'string' ? choice.day : 'tue', time: typeof choice.time === 'string' ? choice.time : '09:00',
  };
}

/** What each outside place needs before it can be used, in one sentence. Nothing is connected until the server says so. */
export const CONNECTIONS: { id: string; name: string; kind: 'channel' | 'approval'; needs: string }[] = [
  { id: 'LinkedIn', name: 'LinkedIn', kind: 'channel', needs: 'You will sign in to LinkedIn once and allow this editor to post videos to your profile or page.' },
  { id: 'Instagram', name: 'Instagram', kind: 'channel', needs: 'You will sign in with the Facebook account that manages your Instagram business profile and allow posting Reels.' },
  { id: 'YouTube', name: 'YouTube', kind: 'channel', needs: 'You will sign in with the Google account that owns the channel and allow uploading videos.' },
  { id: 'slack', name: 'Slack', kind: 'approval', needs: 'Someone who can add apps to your Slack will install Brandmasters Video once and pick the channel for approvals.' },
  { id: 'email', name: 'Email', kind: 'approval', needs: 'You will give the address approval requests are sent from, and each approver’s address.' },
];

/** The account a channel name posts through: "Reels 9:16" goes to Instagram, "YouTube Shorts" to YouTube. */
export function connectionFor(channel: string): string {
  if (/reels|instagram/i.test(channel)) return 'Instagram';
  if (/youtube/i.test(channel)) return 'YouTube';
  if (/linkedin/i.test(channel)) return 'LinkedIn';
  return channel;
}

// ---------- the request for a yes ----------

/** The message that asks for a yes, as it is sent to Slack. The editor shows a picture of exactly this. */
export interface ApprovalMessage {
  /** The Slack channel it goes to. */
  channel: string;
  /** Who it comes from. */
  from: string;
  text: string;
  /** The attachment: the video's title, then its length and where it posts. */
  title: string;
  detail: string;
  /** The two buttons, in order. Both open the approval page. */
  actions: [string, string];
}

export const APPROVAL_CHANNEL = '#video-approvals';

export function approvalMessage(p: Project, now: Date): ApprovalMessage {
  const first = p.approval.approver.trim().split(/\s+/)[0];
  const where = postPlanWords(p, now).replace(' on ', ', ').replace(' as soon as it is approved', ' once approved');
  return {
    channel: APPROVAL_CHANNEL, from: 'Brandmasters Video',
    text: first ? `${first}, a video is ready for your yes.` : 'A video is ready for your yes.',
    title: p.title,
    detail: `${clock(projectDurations(p).out)}${where ? ` · posts to ${where}` : ''}`,
    actions: ['Approve', 'Ask for changes'],
  };
}

/** "0:18 · make the title bigger", or the text alone for a note about the whole video. */
export const noteLine = (note: Pick<ApprovalNote, 'text' | 'tOut'>): string => (note.tOut === undefined ? note.text : `${clock(note.tOut)} · ${note.text}`);

// ---------- Home and the rail ----------

/** Where "Review" opens a video: the first step marked worth a look or waiting for a person. */
export function firstReviewStep(steps: StepState[], status?: ProjectStatus): StepKey {
  if (status === 'scheduled' || status === 'posted') return 'schedule';
  return steps.find(s => s.status === 'review')?.key ?? steps.find(s => s.status === 'needs-you' || s.status === 'failed')?.key ?? 'cut';
}

/** How far a video that is editing itself has got: "Step 4 of 10", counting the steps that are switched on. */
export function runProgress(steps: StepState[]): { at: number; of: number; current: StepState | null } {
  const on = steps.filter(s => s.status !== 'off');
  const working = on.findIndex(s => s.status === 'working');
  const next = working >= 0 ? working : on.findIndex(s => s.status === 'waiting');
  const at = next >= 0 ? next + 1 : on.length;
  return { at, of: on.length, current: on[at - 1] ?? null };
}

// ---------- versions for other channels ----------

/** The project a family of versions started from. */
export const versionRoot = (p: { id: string; parentId?: string }): string => p.parentId ?? p.id;

/** The other versions of the same video: the original and everything Repurpose made from it, without `p` itself. */
export function siblingsOf<T extends { id: string; parentId?: string }>(all: T[], p: { id: string; parentId?: string }): T[] {
  const root = versionRoot(p);
  return all.filter(x => x.id !== p.id && versionRoot(x) === root);
}

// ---------- who owns which part of the document ----------

/**
 * The server writes some parts of the document (files, the yes, the posts); the editor writes the rest.
 * This returns the editor's copy with the server's parts laid over it. The server uses it on every save
 * (so a save can never undo an approval), and the editor uses it when the server's copy changed.
 *
 * The server's parts: `media`, `status`, `parentId`, `channel`; `export.file`, `renderedAt`, `files`;
 * `approval.state`, `token`, `sentAt`, `at`, `notes`, `note`; `schedule.state`, `at`, `posts`;
 * and the `steps` entries of export, approval, schedule and repurpose.
 */
const SERVER_STEPS: ReadonlySet<StepKey> = new Set<StepKey>(['export', 'approval', 'schedule', 'repurpose']);

export function withServerParts(doc: Project, server: Project): Project {
  const { file, renderedAt, files } = server.export;
  const { state, token, sentAt, at, notes, note, delivery } = server.approval;
  return {
    ...doc,
    media: server.media, status: server.status, parentId: server.parentId, channel: server.channel,
    // "Correct the footage" is on and this copy was never measured: the server's measurement (made at export) is taken.
    look: doc.look.correct && !doc.look.correction && server.look.correction ? { ...doc.look, correction: server.look.correction } : doc.look,
    export: { ...doc.export, file, renderedAt, files },
    approval: { ...doc.approval, state, token, sentAt, at, notes, note, delivery },
    schedule: { ...doc.schedule, state: server.schedule.state, at: server.schedule.at, posts: server.schedule.posts },
    steps: doc.steps.map(s => (SERVER_STEPS.has(s.key) ? server.steps.find(x => x.key === s.key) ?? s : s)),
  };
}

/** True when the two copies agree on every part the server writes. */
export function sameServerParts(a: Project, b: Project): boolean {
  const parts = (p: Project) => JSON.stringify([p.look.correct ? p.look.correction ?? null : null, p.media?.id, p.status, p.parentId, p.channel, p.export.file, p.export.renderedAt, p.export.files, p.approval.state, p.approval.token, p.approval.sentAt, p.approval.at, p.approval.notes, p.approval.note, p.approval.delivery, p.schedule.state, p.schedule.at, p.schedule.posts, p.steps.filter(x => SERVER_STEPS.has(x.key))]);
  return parts(a) === parts(b);
}

/** Any value as text with its keys in order and nothing undefined, so two copies that say the same compare equal. */
function canon(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
}

/**
 * True when two copies agree on everything a person edits (all but the server's parts and the save time).
 * This is how the editor tells "the server finished something" from "someone changed this video in another window".
 */
export function sameUserParts(a: Project, b: Project): boolean {
  return canon({ ...withServerParts(a, b), updatedAt: '' }) === canon({ ...b, updatedAt: '' });
}
