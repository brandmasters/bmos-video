import { useState } from 'react';
import { BUILT_IN_LOOKS, STEP_NAMES, type Workflow, type WorkflowStep } from '@bmv/shared';
import { Icon } from '../components/Icon';
import { CAPTION_STYLES } from '../lib/captionStyles';
import { useLibrary } from '../state/library';

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const list = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/** One step of a workflow in a plain sentence, as on the approved design's recipe card. */
function say(step: WorkflowStep): string {
  const c = step.choice;
  switch (step.key) {
    case 'cut': {
      const kinds = [c.fillers && 'filler words', c.silences && `silences over ${c.silenceOver} second`, c.retakes && 'retakes, keeping the best take'].filter((x): x is string => !!x);
      return kinds.length ? `Cut ${list(kinds)}.` : 'Cut nothing.';
    }
    case 'voice': return `Give the voice a ${c.clean} clean.`;
    case 'colour': return `Correct the colour, then apply ${BUILT_IN_LOOKS.find(l => l.id === c.look)?.name ?? 'a look'}.`;
    case 'graphics': {
      const kinds = [c.intro && 'brand intro', c.title && 'name titles', c.logo && 'logo in the corner'].filter((x): x is string => !!x);
      return kinds.length ? `Add ${list(kinds)}.` : 'Add no graphics.';
    }
    case 'captions': return `Caption it in ${c.language === 'en' ? 'English' : 'the words as spoken'}, ${CAPTION_STYLES[c.style as keyof typeof CAPTION_STYLES] ?? 'Clean line'} style.`;
    case 'music': return `Lay ${lower(String(c.style))} music under the speech${c.sfx ? ', with a few small hits' : ''}.`;
    case 'export': return `Export ${c.aspect} at ${c.height}p.`;
    case 'approval': return c.approver ? `Ask ${c.approver} for a yes.` : 'Ask for a yes before anything goes out.';
    case 'schedule': return `Post to ${c.channel} once it is approved.`;
    case 'repurpose': return c.targets ? `Then make it again for ${c.targets}.` : 'Offer other channels afterwards.';
  }
}

function Recipe({ workflow }: { workflow: Workflow }) {
  return (
    <div className="ve-card ve-recipe ve-recipe--read">
      <h3>The whole workflow, in plain words</h3>
      <ol>
        {workflow.steps.map((s, i) => (
          <li key={s.key} className={s.on ? undefined : 'is-off'}><i>{i + 1}</i><span><b>{STEP_NAMES[s.key]}.</b> {s.on ? say(s) : 'Skipped.'}</span></li>
        ))}
      </ol>
    </div>
  );
}

/** The saved workflows, to read. Changing them comes with the stage that runs them. */
export function Workflows() {
  const workflows = useLibrary(s => s.workflows);
  const [picked, setPicked] = useState(workflows[0]?.id);
  const workflow = workflows.find(w => w.id === picked) ?? workflows[0];
  return (
    <main className="ve-screen ve-screen--scroll">
      <div className="ve-wfpage">
        <aside className="ve-wfside">
          <h3>Workflows</h3>
          {workflows.map(w => (
            <button key={w.id} className="ve-wfi" aria-current={w.id === workflow?.id} onClick={() => setPicked(w.id)}>
              {w.name}<small>{w.usedOn ? `Used on ${w.usedOn} videos` : 'Not used yet'}</small>
            </button>
          ))}
        </aside>
        {workflow && (
          <div>
            <div className="ve-wfhead"><div><h1 className="ve-t1">{workflow.name}</h1><p className="ve-sub">Every video dropped on this workflow goes through these steps, in this order.</p></div></div>
            <div className="ve-wfread">
              <Recipe workflow={workflow} />
              <p className="ve-hs ve-soon-line"><Icon name="clock" size={14} />Changing a workflow, and letting it edit a video by itself, come with a later stage. Today you pick one on Home and it is kept with the video.</p>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
