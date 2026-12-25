import type { CaptionStyleId } from '@bmv/shared';
import type { Cue, CueWord } from './cues';
import type { CaptionFont, CaptionFonts } from './fonts';

/** Colours from design/kit/kit.css, written the ASS way (blue, green, red). */
const WHITE = '&HFFFFFF&', GOLD = '&H00B8F5&', INK = '&H181A1B&', NIGHT = '&H131414&';
/** The caption box is 82% solid; ASS counts see-through-ness, 00 to FF. */
const BOX_ALPHA = '&H2E&';

/** Sizes follow the approved design: caption text is 3.1% of a wide frame's width, bold pop 4.4%, 7% above the bottom. */
const CLEAN_SIZE = 0.031, POP_SIZE = 0.044, BOTTOM = 0.07, SIDE = 0.08;

export interface Canvas {
  width: number;
  height: number;
  /** The shape being made ("16:9" | "1:1" | "9:16"). Captions are laid out for it as the preview lays them out; without it, by the frame's own proportions. */
  shape?: string;
}

/**
 * The preview's own numbers for each shape (`.ve-frame[data-shape]` in web/src/styles/publish.css): text size as a share
 * of the frame's width for the boxed styles and for bold pop, how far above the bottom the line sits, and the side margin.
 */
const BY_SHAPE: Record<string, { clean: number; pop: number; bottom: number; side: number }> = {
  '16:9': { clean: CLEAN_SIZE, pop: POP_SIZE, bottom: BOTTOM, side: SIDE },
  '1:1': { clean: 0.042, pop: 0.06, bottom: 0.09, side: SIDE },
  '9:16': { clean: 0.056, pop: 0.08, bottom: 0.15, side: 0.06 },
};

function layout(canvas: Canvas): { clean: number; pop: number; bottom: number; side: number } {
  const known = canvas.shape ? BY_SHAPE[canvas.shape] : undefined;
  if (known) return known;
  const narrow = (16 / 9) / (canvas.width / canvas.height);
  return { clean: CLEAN_SIZE * Math.min(1.7, Math.max(1, narrow)), pop: POP_SIZE * Math.min(1.9, Math.max(1, narrow)), bottom: BOTTOM, side: SIDE };
}

/** A word laid out on a row. `i` is its place among the words it was laid out with. */
interface Placed { text: string; i: number; x: number; width: number }
interface Row { left: number; width: number; words: Placed[] }

const n1 = (n: number): string => String(Math.round(n * 10) / 10);
const clean = (text: string): string => text.replace(/[{}]/g, '').replace(/\\/g, '/').replace(/\s+/g, ' ');

function stamp(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(cs / 360000)}:${p(Math.floor(cs / 6000) % 60)}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}`;
}

const event = (layer: number, start: number, end: number, text: string): string =>
  stamp(end) > stamp(start) ? `Dialogue: ${layer},${stamp(start)},${stamp(end)},Text,,0,0,0,,${text}` : '';

/** A box with round corners, drawn as an ASS shape. */
function box(x: number, y: number, w: number, h: number, r: number, colour: string, alpha = '&H00&'): string {
  const k = r * 0.448, R = x + w, B = y + h;
  const path = `m ${n1(x + r)} ${n1(y)} l ${n1(R - r)} ${n1(y)} b ${n1(R - k)} ${n1(y)} ${n1(R)} ${n1(y + k)} ${n1(R)} ${n1(y + r)} `
    + `l ${n1(R)} ${n1(B - r)} b ${n1(R)} ${n1(B - k)} ${n1(R - k)} ${n1(B)} ${n1(R - r)} ${n1(B)} `
    + `l ${n1(x + r)} ${n1(B)} b ${n1(x + k)} ${n1(B)} ${n1(x)} ${n1(B - k)} ${n1(x)} ${n1(B - r)} `
    + `l ${n1(x)} ${n1(y + r)} b ${n1(x)} ${n1(y + k)} ${n1(x + k)} ${n1(y)} ${n1(x + r)} ${n1(y)}`;
  return `{\\an7\\pos(0,0)\\bord0\\shad0\\1c${colour}\\1a${alpha}\\p1}${path}{\\p0}`;
}

/** Breaks words into rows no wider than `max`, each centred. */
function rows(words: CueWord[], font: CaptionFont, px: number, max: number, canvas: Canvas, spacing = 0): Row[] {
  const wide = (text: string) => font.width(text, px) + spacing * text.length;
  const space = wide(' ');
  const out: Placed[][] = [[]];
  let x = 0;
  words.forEach((w, i) => {
    const text = clean(w.text), width = wide(text);
    if (out[out.length - 1]!.length && x + width > max) { out.push([]); x = 0; }
    out[out.length - 1]!.push({ text, i, x, width });
    x += width + space;
  });
  return out.map(placed => {
    const last = placed[placed.length - 1]!;
    const width = last.x + last.width;
    return { left: (canvas.width - width) / 2, width, words: placed };
  });
}

/** The words of a row as ASS text, with word `spoken` in its own colour. */
const rowText = (row: Row, spoken: number, colour: string, base: string): string =>
  row.words.map(w => (w.i === spoken ? `{\\1c${colour}}${w.text}{\\1c${base}}` : w.text)).join(' ');

/** When each word is "the word being spoken": from its start to the next word's start, with no gaps from `start` to `end`. */
const turns = (words: CueWord[], start: number, end: number): { i: number; start: number; end: number }[] =>
  words.map((w, i) => ({ i, start: i === 0 ? start : w.start, end: words[i + 1]?.start ?? end }));

/** Clean line and word by word: white text on a dark round box, bottom centre. Word by word puts a gold tab under the spoken word. */
function boxed(cue: Cue, canvas: Canvas, font: CaptionFont, byWord: boolean): string[] {
  const { clean: size, bottom: BOTTOM, side: SIDE } = layout(canvas);
  const em = canvas.width * size;
  const boxH = 1.7 * em, padX = 0.6 * em, pitch = 1.78 * em;
  const laid = rows(cue.words, font, em, canvas.width * (1 - 2 * SIDE) - 2 * padX, canvas);
  const out: string[] = [];
  laid.forEach((row, r) => {
    const cy = canvas.height * (1 - BOTTOM) - boxH / 2 - (laid.length - 1 - r) * pitch;
    const at = `{\\an5\\pos(${n1(canvas.width / 2)},${n1(cy)})\\fs${n1(font.assSize(em))}\\bord0\\shad0\\1c${WHITE}}`;
    out.push(event(0, cue.start, cue.end, box(row.left - padX, cy - boxH / 2, row.width + 2 * padX, boxH, 0.4 * em, NIGHT, BOX_ALPHA)));
    if (!byWord) { out.push(event(2, cue.start, cue.end, at + rowText(row, -1, WHITE, WHITE))); return; }
    for (const t of turns(cue.words, cue.start, cue.end)) {
      const mine = row.words.find(w => w.i === t.i);
      if (mine) out.push(event(1, t.start, t.end, box(row.left + mine.x - 0.15 * em, cy - 0.66 * em, mine.width + 0.3 * em, 1.32 * em, 0.25 * em, GOLD)));
      out.push(event(2, t.start, t.end, at + rowText(row, t.i, INK, WHITE)));
    }
  });
  return out;
}

/** Bold pop: two or three big words at a time, dark outline, the spoken word in gold, each group popping in. */
function pop(cue: Cue, canvas: Canvas, font: CaptionFont): string[] {
  const { pop: size, bottom: BOTTOM, side: SIDE } = layout(canvas);
  const em = canvas.width * size;
  const groups: CueWord[][] = [[]];
  for (const w of cue.words) {
    const g = groups[groups.length - 1]!;
    const letters = g.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length;
    if (g.length >= 3 || (g.length && letters > 16)) groups.push([w]); else g.push(w);
  }
  const out: string[] = [];
  groups.forEach((group, g) => {
    const row = rows(group, font, em, Infinity, canvas, -0.02 * em)[0]!;
    const px = em * Math.min(1, (canvas.width * (1 - 2 * SIDE)) / row.width);
    const at = `\\an5\\pos(${n1(canvas.width / 2)},${n1(canvas.height * (1 - BOTTOM) - 0.85 * em)})\\fs${n1(font.assSize(px))}\\fsp${n1(-0.02 * px)}`
      + `\\bord${n1(0.08 * px)}\\shad0\\1c${WHITE}\\3c${NIGHT}`;
    for (const t of turns(group, g === 0 ? cue.start : group[0]!.start, groups[g + 1]?.[0]!.start ?? cue.end)) {
      const popIn = t.i === 0 ? '\\fscx86\\fscy86\\t(0,90,\\fscx100\\fscy100)' : '';
      out.push(event(1, t.start, t.end, `{${at}${popIn}}${rowText(row, t.i, GOLD, WHITE)}`));
    }
  });
  return out;
}

/** The whole captions file for libass, laid out for one frame size and one caption style. */
export function buildAss(cues: Cue[], style: CaptionStyleId, canvas: Canvas, fonts: CaptionFonts): string {
  const font = style === 'bold-pop' ? fonts.extrabold : fonts.semibold;
  const events = cues.flatMap(cue => (style === 'bold-pop' ? pop(cue, canvas, font) : boxed(cue, canvas, font, style === 'word-by-word')));
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${canvas.width}`, `PlayResY: ${canvas.height}`, 'ScaledBorderAndShadow: yes', 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Text,${font.family},40,&H00FFFFFF,&H00FFFFFF,&H00131414,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events.filter(Boolean), '',
  ].join('\n');
}
