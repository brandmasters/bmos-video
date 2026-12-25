import { clock, projectDurations, whenShort } from '@bmv/shared';
import { useEditor, type SaveState } from '../state/editor';
import { go, lastProjectId, type Route } from '../state/router';
import { useLibrary, useWorkflowName } from '../state/library';
import { saveWorkflow, useWorkflows } from '../workflows/state';
import { Icon, type IconName } from './Icon';
import { openShortcuts } from './Shortcuts';
import { Pill, WorkflowFace, YouFace } from './parts';

const SAVE: Record<SaveState, { icon: IconName; text: string }> = {
  saved: { icon: 'tick', text: 'Saved' },
  saving: { icon: 'dots', text: 'Saving' },
  retry: { icon: 'warn', text: 'Not saved, trying again' },
};

function Crumb() {
  const project = useEditor(s => (s.phase === 'ready' ? s.history?.present : undefined));
  const save = useEditor(s => s.save);
  const workflow = useWorkflowName(project?.workflowId);
  if (!project) return null;
  const { source, out } = projectDurations(project);
  return (
    <div className="ve-crumb">
      <b>{project.title}</b>
      {workflow && <span className="ve-pill"><span style={{ marginLeft: -6 }}><WorkflowFace /></span>{workflow}</span>}
      <span className="ve-pill ve-num" title="Length before and after the cut">{clock(source)} → {clock(out)}</span>
      <span className={`ve-save ve-save--${save}`} role="status"><Icon name={SAVE[save].icon} size={14} />{SAVE[save].text}</span>
    </div>
  );
}

function ReviewButton({ route }: { route: Extract<Route, { name: 'editor' }> }) {
  const approval = useEditor(s => (s.phase === 'ready' ? s.history?.present.approval : undefined));
  const schedule = useEditor(s => (s.phase === 'ready' ? s.history?.present.schedule : undefined));
  if (!approval || !schedule) return null;
  if (approval.state === 'approved') {
    if (schedule.state === 'posted') return <Pill tone="green" icon="tick">Posted</Pill>;
    if (schedule.state === 'failed') return <Pill tone="red" icon="warn">A post did not go out</Pill>;
    if (schedule.state === 'scheduled') return <Pill tone="violet" icon="cal">Scheduled{schedule.at ? ` · ${whenShort(new Date(schedule.at))}` : ''}</Pill>;
    return <Pill tone="green" icon="tick">Approved</Pill>;
  }
  if (route.step === 'approval') return null;
  const first = approval.approver.trim().split(/\s+/)[0];
  if (approval.state === 'sent') return <button className="ve-btn" onClick={() => go({ ...route, step: 'approval' })}><Icon name="clock" size={14} />Waiting for {first || 'a yes'}</button>;
  // One ink button per view: on the Export step the ink button makes the video.
  const ink = route.step !== 'export';
  return <button className={`ve-btn${ink ? ' ve-btn--ink' : ''}`} onClick={() => go({ ...route, step: 'approval' })}>Review and approve</button>;
}

/** The Workflows screen's one ink button. It wakes up when the workflow on screen has changes to keep. */
function SaveWorkflow() {
  const first = useLibrary(s => s.workflows[0]?.id);
  const picked = useWorkflows(s => s.picked) ?? first;
  const dirty = useWorkflows(s => !!picked && !!s.drafts[picked]);
  const saving = useWorkflows(s => s.saving);
  return (
    <button className="ve-btn ve-btn--ink" disabled={!dirty || saving} title={dirty ? undefined : 'Nothing new to save'} onClick={() => picked && void saveWorkflow(picked)}>
      {saving ? 'Saving' : 'Save workflow'}
    </button>
  );
}

export function TopBar({ route }: { route: Route }) {
  const last = route.name === 'editor' ? route.id : lastProjectId();
  const tab = (name: Route['name']) => (route.name === name ? 'is-on' : undefined);
  return (
    <header className="ve-top">
      <button className="ve-brand" onClick={() => go({ name: 'home' })} aria-label="Brandmasters Video Editor, home"><img src="/kit/flower.svg" alt="" />Video</button>
      <nav className="ve-nav" aria-label="Main">
        <button className={tab('home')} onClick={() => go({ name: 'home' })}>Home</button>
        <button className={tab('editor')} disabled={!last} title={last ? undefined : 'Open a video first'} onClick={() => last && go({ name: 'editor', id: last, step: 'cut' })}>Editor</button>
        <button className={tab('workflows')} onClick={() => go({ name: 'workflows' })}>Workflows</button>
      </nav>
      {route.name === 'editor' && <Crumb />}
      <div className="ve-top-r">
        {route.name === 'editor' && <ReviewButton route={route} />}
        {route.name === 'workflows' && <SaveWorkflow />}
        <button className="ve-keys" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (press ?)" onClick={openShortcuts}>?</button>
        <YouFace />
      </div>
    </header>
  );
}
