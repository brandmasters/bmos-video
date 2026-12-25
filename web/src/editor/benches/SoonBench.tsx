import type { StepKey } from '@bmv/shared';
import { Icon, type IconName } from '../../components/Icon';
import { Pill, Switch, type Tone } from '../../components/parts';
import type { StepView } from '../../lib/steps';

type SoonKey = Exclude<StepKey, 'cut' | 'captions' | 'export' | 'approval'>;
interface Row { icon: IconName; title: string; note: string }
interface Soon { title: string; line: string; tone: Tone | 'mint'; rows: Row[]; pickLabel?: string; picks?: string[] }

/** What each coming step will do, in the approved design's own words. */
const SOON: Record<SoonKey, Soon> = {
  voice: {
    title: 'Clean voice', line: 'Room noise lowered and loudness evened, so the speaker sounds close and clear.', tone: 'green',
    rows: [
      { icon: 'duck', title: 'Lower room noise', note: 'Fan hum and street sound' },
      { icon: 'duck', title: 'Even out loudness', note: 'Quiet words up, loud words down' },
      { icon: 'duck', title: 'Soften mouth clicks', note: 'For close microphones' },
    ],
  },
  colour: {
    title: 'One-click colour', line: 'Correct the footage, then pick a look. Drag a line on the video to compare.', tone: 'gold',
    rows: [{ icon: 'sun', title: 'Correct the footage', note: 'Brighter, warmer white, skin tones evened' }],
    pickLabel: 'Looks', picks: ['Clean daylight', 'Warm studio', 'Soft film', 'Cool boardroom'],
  },
  graphics: {
    title: 'Brand graphics', line: 'From your brand kit. Drag them on the timeline to move them.', tone: 'mint',
    rows: [
      { icon: 'film', title: 'Brand intro', note: 'Logo and the video’s title' },
      { icon: 'type', title: 'Name title', note: 'Who is speaking, and their role' },
      { icon: 'flower', title: 'Logo', note: 'On screen for the whole video' },
    ],
  },
  music: {
    title: 'Music and sound effects', line: 'The music steps back whenever someone speaks.', tone: 'gold',
    rows: [
      { icon: 'duck', title: 'Lower under speech', note: 'Full in the intro and pauses, quiet under words' },
      { icon: 'hit', title: 'Sound effects', note: 'A few small hits where the video turns' },
    ],
    pickLabel: 'Style', picks: ['Warm, light', 'Upbeat', 'Calm piano', 'No music'],
  },
  schedule: {
    title: 'Schedule the post', line: 'It is scheduled the moment you approve, and you get one note to say so.', tone: 'violet',
    rows: [{ icon: 'cal', title: 'Day and time', note: 'Pick a slot, or post as soon as it is approved' }],
    pickLabel: 'Posts to', picks: ['LinkedIn', 'Instagram', 'YouTube'],
  },
  repurpose: {
    title: 'Use it on another channel', line: 'Pick a channel. That channel’s own workflow edits a new version.', tone: 'blue',
    rows: [
      { icon: 'film', title: 'Reels 9:16', note: 'A short, tall cut with bold captions' },
      { icon: 'film', title: 'YouTube Shorts', note: 'A tall cut, captions word by word' },
    ],
  },
};

/** A step that arrives in the next stage: the designed bench, shown but not yet switched on. */
export function SoonBench({ step }: { step: StepView }) {
  const soon = SOON[step.key as SoonKey];
  return (
    <div className="ve-b" data-b={step.key}>
      <div className="ve-bh">
        <div className="ve-eyebrow">Step {step.number} · {step.name} <span className="ve-who"><Pill icon="clock">Coming in the next stage</Pill></span></div>
        <h2 className="ve-h">{soon.title}</h2>
        <p className="ve-hs">{soon.line}</p>
      </div>
      <div className="ve-bb ve-soon">
        <div className="ve-sec">
          {soon.rows.map(r => (
            <div className="ve-opt" key={r.title}>
              <span className="ve-opt-ic" style={{ background: `var(--${soon.tone}-soft)`, color: `var(--${soon.tone}-ink)` }}><Icon name={r.icon} size={18} /></span>
              <div><b>{r.title}</b><small>{r.note}</small></div>
              <span className="ve-sp" />
              <Switch on={false} label={`${r.title}, coming in the next stage`} disabled />
            </div>
          ))}
        </div>
        {soon.picks && (
          <div className="ve-sec">
            <div className="ve-lab">{soon.pickLabel}</div>
            <div className="ve-chips">{soon.picks.map(p => <button key={p} className="ve-chip" disabled>{p}</button>)}</div>
          </div>
        )}
        <p className="ve-hs ve-soon-line"><Icon name="clock" size={14} />This step is not switched on yet. Cut, Captions, Export and Approval work today.</p>
      </div>
    </div>
  );
}
