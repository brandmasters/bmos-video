import type { StepKey } from '@bmv/shared';
import { Icon } from '../components/Icon';
import { YouFace } from '../components/parts';
import type { StepView } from '../lib/steps';

function StateMark({ step }: { step: StepView }) {
  switch (step.state) {
    case 'done': return <Icon name="tick" size={15} />;
    case 'you': return <YouFace small />;
    case 'needs': return <Icon name="dot" size={16} />;
    case 'review': return <Icon name="eye" size={15} />;
    case 'work': return <Icon name="dots" size={16} />;
    case 'sched': return <Icon name="cal" size={14} />;
    case 'failed': return <Icon name="warn" size={15} />;
    case 'wait': return <>{step.number}</>;
  }
}

/** The ten steps across the top. Each one says where it stands and opens its bench. */
export function StepRail({ steps, current, onPick }: { steps: StepView[]; current: StepKey; onPick(step: StepKey): void }) {
  return (
    <nav className="ve-rail" aria-label="Workflow steps">
      {steps.map(s => (
        <button
          key={s.key} className={`ve-step${s.key === current ? ' is-sel' : ''}${s.off ? ' is-off' : ''}`} data-step={s.key} data-state={s.state}
          aria-current={s.key === current ? 'step' : undefined} title={`${s.name}: ${s.meaning}`} onClick={() => onPick(s.key)}
        >
          <span className="ve-st"><StateMark step={s} /></span>
          <span className="ve-step-t"><b>{s.name}</b><i>{s.summary}</i></span>
        </button>
      ))}
    </nav>
  );
}
