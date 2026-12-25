import { useEffect, useState } from 'react';
import { clock, type CaptionLine, type CaptionStyleId, type Project, type Word } from '@bmv/shared';
import { Icon } from '../../components/Icon';
import { Pill, Switch } from '../../components/parts';
import { reflowCaptions } from '../../lib/captionLines';
import { CAPTION_STYLE_IDS, CAPTION_STYLES } from '../../lib/captionStyles';
import type { StepView } from '../../lib/steps';
import { player } from '../../player/player';
import { apply } from '../../state/editor';
import { showToast } from '../../state/toast';
import { Who } from './Who';

type Captions = Project['captions'];
const change = (patch: Partial<Captions>, say?: string) => apply(p => ({ ...p, captions: { ...p.captions, ...patch }, updatedAt: new Date().toISOString() }), say, 'captions');

const LANGUAGES: { id: string; name: string; needsKey: boolean }[] = [
  { id: 'en', name: 'English', needsKey: false },
  { id: 'hi', name: 'Hindi', needsKey: true },
  { id: 'source', name: 'As spoken', needsKey: false },
];

function setLine(id: string, patch: Partial<CaptionLine>, say: string): void {
  apply(p => {
    const lines = p.captions.lines.map(l => (l.id === id ? { ...l, ...patch } : l));
    const next = { ...p, captions: { ...p.captions, lines }, updatedAt: new Date().toISOString() };
    // Handing a line back lays it out from the speech again.
    return patch.edited === false ? reflowCaptions(next) : next;
  }, say, 'captions');
}

function LineRow({ line }: { line: CaptionLine }) {
  const [draft, setDraft] = useState(line.text);
  useEffect(() => setDraft(line.text), [line.text]);
  const save = () => {
    const text = draft.trim();
    if (!text) { setDraft(line.text); return; }
    if (text !== line.text) setLine(line.id, { text, edited: true }, 'Caption changed');
  };
  return (
    <li className="ve-capline">
      <button className="ve-capline-t ve-num" title="Show this line on the video" onClick={() => { player.pause(); player.seek(line.start + 0.01); }}>{clock(line.start)}</button>
      <input
        className="ve-in" value={draft} aria-label={`Caption at ${clock(line.start)}`}
        onChange={e => setDraft(e.target.value)} onBlur={save}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(line.text); }}
      />
      {line.edited && <button className="ve-link" title="Use the spoken words again" onClick={() => setLine(line.id, { edited: false }, 'Caption back to the spoken words')}>Reset</button>}
    </li>
  );
}

/** Shown when the speaker mixes two languages: what is said, and what viewers read today. */
function MixedSpeech({ project, words }: { project: Project; words: Word[] }) {
  const para = words.find(w => w.lang && w.lang !== 'en' && w.kind === 'word')?.para;
  const said = words.filter(w => w.para === para && w.kind === 'word');
  if (!said.length) return null;
  const first = project.speaker.name.split(' ')[0];
  return (
    <>
      <div className="ve-hx ve-sec">
        <div>
          <h4>What {first} says</h4>
          <p>{said.map(w => (w.lang !== 'en' ? <u key={w.id}>{w.text} </u> : `${w.text} `))}</p>
        </div>
        <Icon name="arrow" />
        <div>
          <h4>What viewers read</h4>
          <p className="ve-hx-wait"><Pill tone="orange" icon="key">Needs a key</Pill>One clean language for mixed speech comes when a speech key is added. Until then, captions show the words as spoken.</p>
        </div>
      </div>
      <div className="ve-row ve-hx-acts"><button className="ve-btn ve-btn--s" onClick={() => { player.pause(); player.seek(said[0]!.start + 0.05); }}>Show it on the video</button></div>
    </>
  );
}

export function CaptionsBench({ project, step }: { project: Project; step: StepView }) {
  const { captions } = project;
  const words = project.transcript?.words ?? [];
  const pickLanguage = (l: (typeof LANGUAGES)[number]) => {
    if (l.needsKey) showToast(`${l.name} captions need a speech key. That comes with the next stage.`);
    else if (captions.language !== l.id) change({ language: l.id }, `Captions: ${l.name}`);
  };
  const language = LANGUAGES.find(l => l.id === captions.language && !l.needsKey) ?? LANGUAGES[2]!;
  return (
    <div className="ve-b" data-b="captions">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 5 · Captions <Who state={step.state} /></div>
        <h2 className="ve-h">{captions.on ? (language.id === 'source' ? 'Captions as spoken' : `Captions in ${language.name}`) : 'Captions are off'}</h2>
        <p className="ve-hs">Pick a style. Fix any line by hand.</p>
      </div>
      <div className="ve-bb">
        <div className="ve-opt ve-sec">
          <span className="ve-opt-ic ve-opt-ic--pink"><Icon name="type" size={18} /></span>
          <div><b>Show captions</b><small>Drawn on the video, and in the finished file</small></div>
          <span className="ve-sp" />
          <Switch on={captions.on} label="Show captions" onChange={on => change({ on }, on ? 'Captions on' : 'Captions off')} />
        </div>
        <MixedSpeech project={project} words={words} />
        <div className="ve-two ve-sec">
          <div>
            <div className="ve-lab">Language</div>
            <div className="ve-chips">
              {LANGUAGES.map(l => (
                <button key={l.id} className="ve-chip" aria-pressed={l.id === language.id} aria-disabled={l.needsKey || undefined} onClick={() => pickLanguage(l)}>
                  {l.name}{l.needsKey && <span className="ve-keytag"><Icon name="key" size={12} />Needs a key</span>}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="ve-lab">Style</div>
            <div className="ve-chips">
              {CAPTION_STYLE_IDS.map((id: CaptionStyleId) => (
                <button key={id} className="ve-chip" aria-pressed={captions.style === id} onClick={() => captions.style !== id && change({ style: id }, `Captions: ${CAPTION_STYLES[id]}`)}>{CAPTION_STYLES[id]}</button>
              ))}
            </div>
          </div>
        </div>
        <div className="ve-sec">
          <div className="ve-lab">Lines</div>
          {captions.lines.length
            ? <ul className="ve-caplines">{captions.lines.map(l => <LineRow key={l.id} line={l} />)}</ul>
            : <p className="ve-hs">No speech was heard, so there are no lines yet.</p>}
        </div>
      </div>
    </div>
  );
}
