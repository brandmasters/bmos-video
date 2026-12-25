import { BUILT_IN_LOOKS, type Workflow } from '@bmv/shared';
import { CAPTION_STYLES } from '../lib/captionStyles';

/** "Warm studio · Clean line · Warm, light": the three choices people recognise a workflow by. */
export function workflowLine(w: Workflow): string {
  const choice = (key: string, field: string) => w.steps.find(s => s.key === key && s.on)?.choice[field];
  const look = BUILT_IN_LOOKS.find(l => l.id === choice('colour', 'look'))?.name;
  const style = CAPTION_STYLES[choice('captions', 'style') as keyof typeof CAPTION_STYLES];
  return [look, style, choice('music', 'style')].filter(Boolean).join(' · ');
}

export function WorkflowPicker({ workflows, picked, onPick }: { workflows: Workflow[]; picked: string; onPick(id: string): void }) {
  const move = (from: number, by: number) => {
    const next = workflows[(from + by + workflows.length) % workflows.length];
    if (!next) return;
    onPick(next.id);
    document.getElementById(`ve-wfc-${next.id}`)?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Workflow">
      {workflows.map((w, i) => (
        <button
          key={w.id} id={`ve-wfc-${w.id}`} className="ve-wfc" role="radio" aria-checked={picked === w.id} tabIndex={picked === w.id ? 0 : -1}
          onClick={() => onPick(w.id)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); move(i, 1); }
            if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); move(i, -1); }
          }}
        >
          <span className="ve-radio" />
          <span className="ve-wfc-t"><b>{w.name}</b><span>{workflowLine(w)}</span></span>
          <span className="ve-dots" title={`${w.steps.filter(s => s.on).length} steps`}>{w.steps.map(s => <i key={s.key} className={s.on ? 'g' : undefined} />)}</span>
        </button>
      ))}
    </div>
  );
}
