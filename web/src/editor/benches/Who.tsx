import { WorkflowFace, YouFace } from '../../components/parts';
import type { RailState } from '../../lib/steps';

/** Whose work the step is, at the right of the bench's eyebrow. */
export function Who({ state, youSay = 'Changed by you' }: { state: RailState; youSay?: string }) {
  if (state === 'you') return <span className="ve-who"><YouFace small />{youSay}</span>;
  if (state === 'needs') return <span className="ve-who"><YouFace small />Waiting for you</span>;
  if (state === 'done') return <span className="ve-who"><WorkflowFace />Done by the workflow</span>;
  if (state === 'review') return <span className="ve-who"><WorkflowFace />Worth a look</span>;
  return null;
}
