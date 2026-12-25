import { useEffect, useRef, useState } from 'react';
import { clock, MUSIC_STYLES, musicClip, projectDurations, SFX, SFX_IDS, sfxClips, type AudioClip, type Project } from '@bmv/shared';
import { isMock } from '../../api';
import { isLocal } from '../../audio/audioStore';
import { sampleTune, useTracks } from '../../audio/buffers';
import { Icon } from '../../components/Icon';
import { Switch } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { pickClip, useEditor } from '../../state/editor';
import { showToast } from '../../state/toast';
import { AUDIO_TYPES, changeClip, fitSfx, landsOn, placeSfx, removeClip, showClip, useOwnTrack, whenOf } from '../audioActions';
import { Who } from './Who';

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'someone';

/** A slider that is one step of history however far it is dragged. */
function Level({ label, value, max, unit, onChange }: { label: string; value: number; max: number; unit: (v: number) => string; onChange(v: number): void }) {
  return (
    <div>
      <label>{label} <span className="ve-num ve-tune-v">{unit(value)}</span>
        <input type="range" min={0} max={max} step={max / 100} value={value} aria-label={label} onChange={e => onChange(Number(e.target.value))} />
      </label>
    </div>
  );
}

function OwnTrack({ project, music }: { project: Project; music: AudioClip | undefined }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const info = useTracks(s => (music?.file ? s[music.file] : undefined));
  const { out } = projectDurations(project);
  const use = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try { await useOwnTrack(file); } finally { setBusy(false); }
  };
  const line = !music
    ? 'Pick or drop an audio file: MP3, WAV or M4A'
    : info?.state === 'missing'
      ? (isLocal(music.file ?? '') ? 'This track is kept in the browser it was added in. Choose it again here.' : 'This track’s file is not in the editor any more. Choose it again.')
      : !isMock && isLocal(music.file ?? '')
        ? 'Only in this browser, so the finished video would leave it out. Choose it again to keep it with the video.'
      : `${clock(music.duration ?? 0)} long · on the video ${whenOf(music, out)}`;
  return (
    <div
      className={`ve-opt ve-opt--drop${over ? ' is-over' : ''}${info?.state === 'missing' ? ' is-missing' : ''}`} data-own-track
      onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); void use(e.dataTransfer.files[0]); }}
    >
      <span className="ve-opt-ic ve-opt-ic--gold"><Icon name="note" size={18} /></span>
      <div className="ve-opt-t ve-opt-t--fit"><b>{music ? music.name : 'Use your own track'}</b><small className="ve-num">{line}</small></div>
      <span className="ve-sp" />
      <input ref={input} type="file" accept={AUDIO_TYPES} hidden aria-label="Your music file" onChange={e => { void use(e.target.files?.[0]); e.target.value = ''; }} />
      {!music && isMock && <button className="ve-btn ve-btn--s" disabled={busy} onClick={async () => use(await sampleTune())}>Try a sample tune</button>}
      <button className="ve-btn ve-btn--s" disabled={busy} onClick={() => input.current?.click()}><Icon name="up" size={14} />{busy ? 'Reading it' : music ? 'Change' : 'Choose a track'}</button>
      {music && <button className="ve-btn ve-btn--s" onClick={() => removeClip(music)}>Remove</button>}
    </div>
  );
}

function EffectRow({ project, clip }: { project: Project; clip: AudioClip }) {
  const picked = useEditor(s => s.clip === clip.id);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { if (picked) row.current?.scrollIntoView({ block: 'nearest' }); }, [picked]);
  return (
    <div
      ref={row} className={`ve-opt ve-opt--g${picked ? ' is-sel' : ''}`} data-sfx-row={clip.sfx}
      onClick={e => { if (!(e.target as Element).closest('button, input')) { pickClip(clip.id); showClip(project, clip); } }}
    >
      <span className="ve-opt-ic ve-opt-ic--violet"><Icon name="hit" size={18} /></span>
      <div className="ve-opt-t"><b>{clip.name}</b><small className="ve-num">Sound effect at {clock(clip.startOut)}, {landsOn(project, clip)}</small></div>
      <span className="ve-sp" />
      <input className="ve-range-s" type="range" min={0} max={1} step={0.01} value={clip.volume} aria-label={`${clip.name} volume`} title="Volume" onChange={e => changeClip(clip, { volume: Number(e.target.value) })} />
      <button className="ve-btn ve-btn--s ve-btn--icon" aria-label={`Remove ${clip.name} at ${clock(clip.startOut)}`} title="Remove" onClick={() => removeClip(clip)}><Icon name="x" size={14} /></button>
    </div>
  );
}

export function MusicBench({ project, step }: { project: Project; step: StepView }) {
  const music = musicClip(project);
  const effects = sfxClips(project);
  const { out } = projectDurations(project);
  const input = useRef<HTMLInputElement>(null);
  const needsKey = (style: string) => showToast(`“${style}” music needs a music key. That comes with a later stage. Your own track works today.`);
  const title = music ? `Music: ${music.name}` : effects.length ? 'Sound effects, no music' : 'No music';
  const line = music
    ? music.duck ? `The music steps back whenever ${firstName(project.speaker.name)} speaks.` : 'The music stays at one level all the way through.'
    : 'Add your own track, and a few small sound effects where the video turns.';
  const short = !!music && (music.duration ?? 0) < out - 0.5;
  return (
    <div className="ve-b" data-b="music">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 6 · Music <Who state={step.state} /></div>
        <h2 className="ve-h">{title}</h2>
        <p className="ve-hs">{line}</p>
      </div>
      <div className="ve-bb">
        <div className="ve-sec">
          <div className="ve-lab">Style</div>
          <div className="ve-chips">
            {MUSIC_STYLES.map(s => (
              <button key={s} className="ve-chip" aria-pressed={false} aria-disabled onClick={() => needsKey(s)}>{s}<span className="ve-keytag"><Icon name="key" size={12} />Needs a key</span></button>
            ))}
            <button className="ve-chip" aria-pressed={!!music} onClick={() => { if (!music) input.current?.click(); }}>Your own track</button>
            <button className="ve-chip" aria-pressed={!music} onClick={() => { if (music) removeClip(music); }}>No music</button>
            <input ref={input} type="file" accept={AUDIO_TYPES} hidden aria-label="Your own track file" onChange={e => { void useOwnTrack(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </div>
        <div className="ve-sec">
          <OwnTrack project={project} music={music} />
          {music && (
            <>
              <div className="ve-opt">
                <span className="ve-opt-ic ve-opt-ic--gold"><Icon name="duck" size={18} /></span>
                <div><b>Lower under speech</b><small>Full in the intro and pauses, quiet under words</small></div>
                <span className="ve-sp" />
                <Switch on={!!music.duck} label="Lower under speech" onChange={duck => changeClip(music, { duck }, duck ? 'Music lowers under speech' : 'Music stays at one level')} />
              </div>
              <div className="ve-opt">
                <span className="ve-opt-ic ve-opt-ic--gold"><Icon name="loop" size={18} /></span>
                <div><b>Play to the end of the video</b><small>{short || music.loop ? 'The track starts again each time it runs out' : 'This track is long enough without starting again'}</small></div>
                <span className="ve-sp" />
                <Switch on={!!music.loop} label="Play to the end of the video" onChange={loop => changeClip(music, { loop }, loop ? 'Music plays to the end' : 'Music ends with its track')} />
              </div>
              <div className="ve-tune ve-tune--music">
                <Level label="Volume" value={music.volume} max={1} unit={v => `${Math.round(v * 100)}%`} onChange={volume => changeClip(music, { volume })} />
                <Level label="Fade in" value={music.fadeIn ?? 0} max={5} unit={v => `${v.toFixed(1)}s`} onChange={fadeIn => changeClip(music, { fadeIn })} />
                <Level label="Fade out" value={music.fadeOut ?? 0} max={5} unit={v => `${v.toFixed(1)}s`} onChange={fadeOut => changeClip(music, { fadeOut })} />
              </div>
            </>
          )}
        </div>
        <div className="ve-sec">
          <div className="ve-lab">Sound effects</div>
          <div className="ve-chips ve-sfx-add">
            {SFX_IDS.map(id => (
              <button key={id} className="ve-chip ve-chip--sfx" title={`Put a ${SFX[id].name.toLowerCase()} at the playhead`} onClick={() => placeSfx(id)}><Icon name="hit" size={14} />{SFX[id].name}</button>
            ))}
            <span className="ve-sp" />
            <button className="ve-btn ve-btn--s" onClick={fitSfx}>Add where it fits</button>
          </div>
          <p className="ve-hs ve-sfx-hint">{effects.length ? 'Click one to put it at the playhead. Drag them on the timeline to move them.' : 'Click one to put it at the playhead, or let the graphics decide where they go.'}</p>
          {effects.map(c => <EffectRow key={c.id} project={project} clip={c} />)}
        </div>
      </div>
    </div>
  );
}
