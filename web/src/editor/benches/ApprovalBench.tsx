import { useState } from 'react';
import { clock, projectDurations, STEP_NAMES, type Approval, type Project, type StepKey } from '@bmv/shared';
import { Icon } from '../../components/Icon';
import { Pill, YouFace } from '../../components/parts';
import { CAPTION_STYLES } from '../../lib/captionStyles';
import type { StepView } from '../../lib/steps';
import { plural, removedLong } from '../../lib/words';
import { apply } from '../../state/editor';
import { go } from '../../state/router';
import { Who } from './Who';

const setApproval = (patch: Partial<Approval>, say: string) =>
  apply(p => ({ ...p, approval: { ...p.approval, ...patch, at: new Date().toISOString() }, updatedAt: new Date().toISOString() }), say);

function doneLines(p: Project): { key: StepKey; text: string }[] {
  const count = (reason: string) => p.cuts.filter(c => c.reason === reason);
  const { removed, out } = projectDurations(p);
  const parts = [
    plural(count('filler').reduce((n, c) => n + (c.wordIds?.length ?? 0), 0), 'filler'),
    plural(count('silence').length, 'silence'),
    plural(count('retake').length, 'retake'),
  ];
  return [
    { key: 'cut', text: p.cuts.length ? `${removedLong(Math.round(removed))} removed: ${parts.join(', ')}` : 'Nothing removed' },
    { key: 'captions', text: p.captions.on ? `${CAPTION_STYLES[p.captions.style]}, ${plural(p.captions.lines.length, 'line')}` : 'Off' },
    { key: 'export', text: p.export.file ? `${p.export.height}p, ${clock(out)}, ready` : 'Not made yet' },
  ];
}

function AskForChanges({ onDone }: { onDone(): void }) {
  const [note, setNote] = useState('');
  const send = () => { setApproval({ state: 'changes-asked', note: note.trim() }, 'Note kept with the video'); onDone(); };
  return (
    <div className="ve-sec">
      <textarea className="ve-in" rows={2} placeholder="What should change" aria-label="What should change" value={note} onChange={e => setNote(e.target.value)} autoFocus />
      <div className="ve-acts ve-acts--tight">
        <button className="ve-btn" disabled={!note.trim()} onClick={send}>Keep note</button>
        <button className="ve-btn ve-btn--bare" onClick={onDone}>Never mind</button>
      </div>
    </div>
  );
}

export function ApprovalBench({ project, step }: { project: Project; step: StepView }) {
  const [asking, setAsking] = useState(false);
  const { approval } = project;
  const approved = approval.state === 'approved';
  const open = (key: StepKey) => go({ name: 'editor', id: project.id, step: key });
  return (
    <div className="ve-b" data-b="approval">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 8 · Approval <Who state={step.state} youSay="Approved by you" /></div>
        <h2 className="ve-h">{approved ? 'Approved' : 'For your yes'}</h2>
        <p className="ve-hs">Nothing goes out until you say so.</p>
      </div>
      <div className="ve-bb">
        <div className="ve-two ve-two--approval ve-sec">
          <div>
            <div className={`ve-when${approved ? ' is-yes' : ''}`}>
              {approved ? <Pill tone="green" icon="tick">Approved</Pill> : approval.state === 'changes-asked' ? <Pill tone="gold" icon="eye">Changes asked</Pill> : <Pill tone="orange" icon="dot">Needs you</Pill>}
              <h4>{approved ? 'You said yes to this cut' : 'Watch it through, then say yes'}</h4>
              <p>{approved ? 'Make the video on the Export step to get the file.' : `${clock(projectDurations(project).out)} long. Press play on the right.`}</p>
              {approval.state === 'changes-asked' && approval.note && <p className="ve-when-note"><b>Your note:</b> {approval.note}</p>}
              <div className="ve-acts">
                {approved
                  ? <button className="ve-btn ve-btn--bare" onClick={() => setApproval({ state: 'not-sent' }, 'Your yes was taken back')}>Take back your yes</button>
                  : <>
                      <button className="ve-btn ve-btn--ink ve-btn--l" onClick={() => { setAsking(false); setApproval({ state: 'approved', note: undefined }, 'Approved'); }}>Approve</button>
                      <button className="ve-btn ve-btn--l" onClick={() => setAsking(true)}>Ask for changes</button>
                    </>}
              </div>
            </div>
            {asking && !approved && <AskForChanges onDone={() => setAsking(false)} />}
            <p className="ve-hs ve-soon-line"><Icon name="clock" size={14} />Asking someone else in Slack, and posting on a set day, come with the next stage.</p>
          </div>
          <div>
            <div className="ve-lab">What was done</div>
            <ul className="ve-done">
              {doneLines(project).map(l => (
                <li key={l.key}>
                  <span className="ve-st">{l.key === 'cut' && project.cuts.some(c => c.by === 'you') ? <YouFace small /> : <Icon name="tick" size={13} />}</span>
                  <b>{STEP_NAMES[l.key]}</b><span>{l.text}</span>
                  <button className="ve-link" onClick={() => open(l.key)}>Review</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
