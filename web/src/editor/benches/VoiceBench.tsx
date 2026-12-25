import type { Project } from '@bmv/shared';
import { mixer } from '../../audio/mixer';
import { Icon } from '../../components/Icon';
import { Switch } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { apply, setListen, useEditor } from '../../state/editor';
import { Who } from './Who';

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'the speaker';

/**
 * What "Clean voice" does. The preview plays the last two and takes out low rumble; the steady-noise step (hiss, a fan,
 * air conditioning) runs when the video is made, so that line says so. Keep these true to `VOICE` in server/src/export/sound.ts.
 */
const DOES: { title: string; note: string }[] = [
  { title: 'Lowers room noise', note: 'Low rumble here; steady hiss and fan noise too in the finished video' },
  { title: 'Evens out loudness', note: 'Quiet words come up, loud words come down' },
  { title: 'Brings the voice forward', note: 'A little more clarity on every word' },
];

function setClean(clean: boolean): void {
  // The click is the moment the browser lets sound start, so the preview can follow at once.
  mixer.wake();
  setListen('cleaned');
  apply(p => ({ ...p, voice: { ...p.voice, clean }, updatedAt: new Date().toISOString() }), clean ? 'Voice cleaned' : 'Voice as recorded', 'voice');
}

export function VoiceBench({ project, step }: { project: Project; step: StepView }) {
  const { clean } = project.voice;
  const listen = useEditor(s => s.listen);
  const who = firstName(project.speaker.name);
  return (
    <div className="ve-b" data-b="voice">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 2 · Voice <Who state={step.state} /></div>
        <h2 className="ve-h">{clean ? 'Voice cleaned' : 'Voice as recorded'}</h2>
        <p className="ve-hs">{clean ? `Room noise lowered and loudness evened, so ${who} sounds close and clear.` : `One switch makes ${who} sound close and clear.`}</p>
      </div>
      <div className="ve-bb">
        <div className="ve-opt ve-sec">
          <span className="ve-opt-ic ve-opt-ic--green"><Icon name="mic" size={18} /></span>
          <div><b>Clean voice</b><small>For the whole video. Switch it off again at any time.</small></div>
          <span className="ve-sp" />
          <Switch on={clean} label="Clean voice" onChange={setClean} />
        </div>
        <div className="ve-sec">
          <div className="ve-lab">Listen to</div>
          <div className="ve-chips">
            <button className="ve-chip" disabled={!clean} aria-pressed={!clean || listen === 'original'} onClick={() => { mixer.wake(); setListen('original'); }}>Original</button>
            <button className="ve-chip" disabled={!clean} aria-pressed={clean && listen === 'cleaned'} onClick={() => { mixer.wake(); setListen('cleaned'); }}>Cleaned</button>
          </div>
          <p className="ve-hs ve-voice-hint">{clean ? 'Press play and switch between the two. The finished video also takes out steady hiss, which you hear on the Export step.' : 'Switch Clean voice on to compare the two.'}</p>
        </div>
        <div className="ve-sec">
          <div className="ve-lab">What it does</div>
          <ul className="ve-does">
            {DOES.map(d => <li key={d.title}><span className="ve-st"><Icon name="tick" size={14} /></span><b>{d.title}</b><span>{d.note}</span></li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}
