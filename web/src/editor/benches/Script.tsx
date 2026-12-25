import { Fragment, memo, useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { clock, isRemoved, removedRanges, removedWordIds, wordIndexAt, type Project, type Silence, type TakeGroup, type Word } from '@bmv/shared';
import { Icon } from '../../components/Icon';
import { Pill } from '../../components/parts';
import { plural, retiredWordIds } from '../../lib/words';
import { player } from '../../player/player';
import { setSel, toggleTakes, useEditor } from '../../state/editor';
import { go } from '../../state/router';
import { keepThisTake, togglePause } from '../actions';

/** Pauses shorter than this are not worth a pill in the script. */
const SHOWN_PAUSE = 0.6;

type Item = { kind: 'words'; idx: number[] } | { kind: 'takes'; group: TakeGroup };
interface Block { para: number; start: number; first: number; last: number; items: Item[]; mixed: boolean }

/** Everything a word needs to draw itself. One object, so paragraphs can be memoised on it. */
interface Ctx {
  words: Word[];
  indexOf: Map<string, number>;
  gone: Set<string>;
  retired: Set<string>;
  pauseAfter: Map<number, Silence>;
  shortened: Set<string>;
  /** Pauses that sit inside some other cut (a retake, a trimmed stretch). */
  swallowed: Set<string>;
  activeGroups: Set<string>;
}

function buildBlocks(words: Word[], groups: TakeGroup[]): Block[] {
  const groupOf = new Map<string, TakeGroup>();
  for (const g of groups) for (const t of g.takes) for (const id of t.wordIds) groupOf.set(id, g);
  const placed = new Set<string>();
  const blocks: Block[] = [];
  words.forEach((w, i) => {
    let block = blocks[blocks.length - 1];
    if (!block || block.para !== w.para) { block = { para: w.para, start: w.start, first: i, last: i, items: [], mixed: false }; blocks.push(block); }
    block.last = i;
    if (w.lang && w.lang !== 'en' && w.kind === 'word') block.mixed = true;
    const group = groupOf.get(w.id);
    const tail = block.items[block.items.length - 1];
    if (group) {
      if (!placed.has(group.id)) { placed.add(group.id); block.items.push({ kind: 'takes', group }); }
    } else if (tail?.kind === 'words') tail.idx.push(i);
    else block.items.push({ kind: 'words', idx: [i] });
  });
  return blocks;
}

function pausesAfterWords(words: Word[], silences: Silence[]): Map<number, Silence> {
  const out = new Map<number, Silence>();
  for (const s of silences) {
    if (s.end - s.start < SHOWN_PAUSE) continue;
    const i = wordIndexAt(words, s.start + 0.05);
    if (i >= 0) out.set(i, s);
  }
  return out;
}

type PauseState = 'in' | 'shortened' | 'swallowed';

function PausePill({ silence, state }: { silence: Silence; state: PauseState }) {
  const title = { in: 'Click to shorten this pause', shortened: 'Shortened. Click to put the pause back.', swallowed: 'Removed along with the words around it' }[state];
  return (
    <button className={`ve-w ve-w--s${state === 'in' ? '' : ' is-cut'}`} disabled={state === 'swallowed'} onClick={() => togglePause(silence)} title={title}>
      pause {(silence.end - silence.start).toFixed(1)}s
    </button>
  );
}

/** `lo`..`hi` is the selected run of words and `cur` is where the keyboard is; all are -1 when the selection is elsewhere. */
interface Picked { lo: number; hi: number; cur: number }

function Words({ idx, ctx, lo, hi, cur, jumpOnly }: Picked & { idx: number[]; ctx: Ctx; jumpOnly?: boolean }) {
  return (
    <>
      {idx.map(i => {
        const w = ctx.words[i]!;
        const pause = ctx.pauseAfter.get(i);
        const cls = ['ve-w'];
        if (w.kind === 'filler') cls.push('ve-w--f');
        else if (w.lang && w.lang !== 'en') cls.push('ve-w--hi');
        if (ctx.gone.has(w.id)) cls.push('is-cut');
        if (!jumpOnly && i >= lo && i <= hi) cls.push('is-sel');
        if (i === cur) cls.push('is-cur');
        return (
          <Fragment key={w.id}>
            <span id={`ve-w-${i}`} className={cls.join(' ')} data-i={i} data-jump={jumpOnly ? '' : undefined} title={w.kind === 'filler' ? 'Filler word' : undefined}>{w.text}</span>
            {' '}
            {pause && <><PausePill silence={pause} state={ctx.shortened.has(pause.id) ? 'shortened' : ctx.swallowed.has(pause.id) ? 'swallowed' : 'in'} />{' '}</>}
          </Fragment>
        );
      })}
    </>
  );
}

function TakeCard({ group, ctx, open, ...picked }: Picked & { group: TakeGroup; ctx: Ctx; open: boolean }) {
  const takes = [...group.takes].sort((a, b) => a.start - b.start);
  const best = [...takes].sort((a, b) => b.score - a.score)[0]!;
  const active = ctx.activeGroups.has(group.id);
  const kept = takes.find(t => t.id === group.keptTakeId) ?? best;
  const number = (id: string) => takes.findIndex(t => t.id === id) + 1;
  const listed = active ? takes.filter(t => t !== kept) : takes;
  const idx = (ids: string[]) => ids.map(id => ctx.indexOf.get(id)).filter((i): i is number => i !== undefined);
  return (
    <div className={`ve-takes${active ? '' : ' ve-takes--all'}`}>
      <div className="ve-takes-h">
        <Pill tone="blue">Said {takes.length} times</Pill>
        <span>{active ? `Take ${number(kept.id)} kept${kept === best ? ', the best one' : ''}` : `All ${takes.length} takes are in the video`}</span>
        <span className="ve-sp" />
        {active
          ? <button className="ve-link" aria-expanded={open} onClick={() => toggleTakes(group.id)}>{open ? 'Hide them' : `Show the other ${plural(listed.length, 'take')}`}</button>
          : <button className="ve-link" onClick={() => keepThisTake(group, best.id, number(best.id))}>Keep the best one</button>}
      </div>
      {active && <p className="ve-p"><Words idx={idx(kept.wordIds)} ctx={ctx} {...picked} /></p>}
      {(!active || open) && listed.map(t => (
        <div className="ve-take" key={t.id}>
          <b>Take {number(t.id)}</b>
          <div className="ve-take-t">
            <p><Words idx={idx(t.wordIds)} ctx={ctx} {...picked} jumpOnly={active} /></p>
            <small>{t.note}</small>
          </div>
          <button className="ve-btn ve-btn--s" onClick={() => keepThisTake(group, t.id, number(t.id))}>Keep this one</button>
        </div>
      ))}
    </div>
  );
}

function MixedNote({ projectId }: { projectId: string }) {
  return (
    <div className="ve-hing">
      <Icon name="arrow" />
      <p><b>Hindi and English, mixed.</b> Captions show the words as spoken until a speech key is added.</p>
      <button className="ve-link" onClick={() => go({ name: 'editor', id: projectId, step: 'captions' })}>Open captions</button>
    </div>
  );
}

interface ParaProps extends Picked { block: Block; ctx: Ctx; openTakes: Record<string, boolean>; projectId: string }

const Para = memo(function Para({ block, ctx, openTakes, projectId, ...picked }: ParaProps) {
  return (
    <div className="ve-para">
      <time>{clock(block.start)}</time>
      <div>
        {block.items.map(item => item.kind === 'words'
          ? <p className="ve-p" key={item.idx[0]}><Words idx={item.idx} ctx={ctx} {...picked} /></p>
          : <TakeCard key={item.group.id} group={item.group} ctx={ctx} {...picked} open={!!openTakes[item.group.id]} />)}
        {block.mixed && <MixedNote projectId={projectId} />}
      </div>
    </div>
  );
});

function keepInView(el: HTMLElement): void {
  const scroller = el.closest<HTMLElement>('.ve-bb');
  if (!scroller) return;
  const box = scroller.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (r.bottom > box.bottom - 24 || r.top < box.top + 64) scroller.scrollTop += r.top - box.top - box.height * 0.35;
}

/** The transcript. Click a word to jump, drag or shift-click to select, arrow keys to move by word. */
export function Script({ project }: { project: Project }) {
  const words = useMemo(() => project.transcript?.words ?? [], [project.transcript]);
  const silences = project.transcript?.silences;
  const sel = useEditor(s => s.sel);
  const openTakes = useEditor(s => s.openTakes);
  const root = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const userScrolledAt = useRef(0);

  const blocks = useMemo(() => buildBlocks(words, project.takeGroups), [words, project.takeGroups]);
  const removed = useMemo(() => removedRanges(project.cuts.filter(c => !c.silenceId), project.media?.duration ?? 0), [project.cuts, project.media]);
  const ctx = useMemo<Ctx>(() => ({
    words,
    indexOf: new Map(words.map((w, i) => [w.id, i] as const)),
    gone: removedWordIds(words, project.cuts, project.media?.duration ?? 0),
    retired: retiredWordIds(project),
    pauseAfter: pausesAfterWords(words, silences ?? []),
    shortened: new Set(project.cuts.map(c => c.silenceId).filter((id): id is string => !!id)),
    swallowed: new Set((silences ?? []).filter(s => isRemoved(s.start, s.end, removed)).map(s => s.id)),
    activeGroups: new Set(project.cuts.map(c => c.takeGroupId).filter((id): id is string => !!id)),
  }), [words, silences, project, removed]);

  // The word being spoken is marked straight on the page, so a playing video re-renders nothing.
  useEffect(() => {
    const paint = () => {
      const el = document.getElementById(`ve-w-${wordIndexAt(words, player.t)}`);
      if (el?.hasAttribute('data-now')) return;
      root.current?.querySelectorAll('[data-now]').forEach(e => e.removeAttribute('data-now'));
      if (!el) return;
      el.setAttribute('data-now', '');
      // Follow the speech, but never while the reader is scrolling on their own.
      if (player.playing && performance.now() - userScrolledAt.current > 2000) keepInView(el);
    };
    paint();
    return player.subscribe(paint);
  });

  useEffect(() => {
    const stop = () => { dragging.current = false; };
    const scroller = root.current?.closest<HTMLElement>('.ve-bb');
    const scrolled = () => { userScrolledAt.current = performance.now(); };
    addEventListener('pointerup', stop);
    scroller?.addEventListener('wheel', scrolled, { passive: true });
    scroller?.addEventListener('touchmove', scrolled, { passive: true });
    return () => {
      removeEventListener('pointerup', stop);
      scroller?.removeEventListener('wheel', scrolled);
      scroller?.removeEventListener('touchmove', scrolled);
    };
  }, []);

  const jumpTo = (i: number) => { player.pause(); player.seek(words[i]!.start + 0.01); };
  const wordUnder = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-i]') : null);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    const el = wordUnder(e.target);
    if (!el) { setSel(null); return; }
    const i = Number(el.dataset.i);
    jumpTo(i);
    if (el.dataset.jump !== undefined) return;
    setSel(e.shiftKey && sel ? { anchor: sel.anchor, focus: i } : { anchor: i, focus: i });
    dragging.current = true;
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging.current || !sel) return;
    const el = wordUnder(document.elementFromPoint(e.clientX, e.clientY));
    if (!el || el.dataset.jump !== undefined) return;
    const i = Number(el.dataset.i);
    if (i !== sel.focus) setSel({ anchor: sel.anchor, focus: i });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== root.current) return;
    if (e.key === 'Escape') { setSel(null); return; }
    const by = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 } as Record<string, number>)[e.key];
    if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const from = sel?.focus ?? Math.max(0, wordIndexAt(words, player.t));
    let to = Math.min(words.length - 1, Math.max(0, sel ? from + by : from));
    // Folded-away takes cannot hold the cursor: step over them.
    while (words[to] && ctx.retired.has(words[to]!.id)) to += Math.sign(by);
    if (!words[to]) return;
    setSel(e.shiftKey ? { anchor: sel?.anchor ?? from, focus: to } : { anchor: to, focus: to });
    jumpTo(to);
    const el = document.getElementById(`ve-w-${to}`);
    if (el) keepInView(el);
  };

  const lo = sel ? Math.min(sel.anchor, sel.focus) : -1, hi = sel ? Math.max(sel.anchor, sel.focus) : -1;
  return (
    <div
      className="ve-script" ref={root} tabIndex={0} role="group"
      aria-label="Script. Arrow keys move by word. Shift with arrows selects. Delete cuts the selection."
      aria-activedescendant={sel ? `ve-w-${sel.focus}` : undefined}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onKeyDown={onKeyDown}
    >
      {blocks.map(b => {
        const touched = hi >= b.first && lo <= b.last;
        return <Para key={b.first} block={b} ctx={ctx} lo={touched ? lo : -1} hi={touched ? hi : -1} cur={touched && sel ? sel.focus : -1} openTakes={openTakes} projectId={project.id} />;
      })}
    </div>
  );
}
