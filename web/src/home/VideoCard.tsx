import { clock, firstReviewStep, runProgress, STEP_NAMES, whenShort, type StepState } from '@bmv/shared';
import { api, type ProjectSummary } from '../api';
import { Icon } from '../components/Icon';
import { Pill } from '../components/parts';
import { removeProject } from '../state/home';
import { useLiveJob } from '../state/jobs';
import { useWorkflowName } from '../state/library';
import { go } from '../state/router';
import { STATUS } from './status';

const dot = (s: StepState, project: ProjectSummary): string | undefined => {
  if (s.key === 'schedule' && project.status === 'scheduled') return 'v';
  if (s.status === 'done' || s.status === 'changed') return 'g';
  if (s.status === 'needs-you' || s.status === 'review' || s.status === 'failed') return 'o';
  return s.status === 'working' ? 'b' : undefined;
};

/** The few words at the right of the status: how far it is, why it needs you, or when it posts. */
function aside(p: ProjectSummary, percent: number | null): string {
  if (percent !== null) return `${percent}%`;
  if (p.status === 'editing-itself') { const run = runProgress(p.steps); return `Step ${run.at} of ${run.of}`; }
  if (p.status === 'needs-you') {
    const approval = p.steps.find(s => s.key === 'approval');
    if (p.steps.some(s => s.status === 'failed')) return 'A post did not go out';
    if (approval?.summary === 'Changes asked') return 'Changes asked';
    return approval?.status === 'working' ? 'Waiting for a yes' : approval?.status === 'needs-you' ? 'For your yes' : clock(p.duration);
  }
  if ((p.status === 'scheduled' || p.status === 'posted') && p.postAt) return whenShort(new Date(p.postAt));
  return clock(p.duration);
}

/** The line under the steps: what the workflow just did, why it wants a look, or which workflow made it. */
function line(p: ProjectSummary, workflow: string | null): string {
  if (p.status === 'editing-itself') {
    const last = [...p.steps].reverse().find(s => (s.status === 'done' || s.status === 'review') && s.summary);
    const now = p.steps.find(s => s.status === 'working');
    return last ? `${STEP_NAMES[last.key]}: ${last.summary.charAt(0).toLowerCase()}${last.summary.slice(1)}` : now ? `Starting with ${STEP_NAMES[now.key].toLowerCase()}` : 'Starting';
  }
  if (p.status === 'needs-you') {
    const review = p.steps.find(s => s.status === 'review');
    if (review) return `${STEP_NAMES[review.key]} ${review.key === 'captions' ? 'are' : 'is'} worth a look`;
  }
  return workflow ?? (p.status === 'importing' ? 'Coming in' : 'No workflow');
}

export function VideoCard({ project }: { project: ProjectSummary }) {
  const job = useLiveJob(project.id);
  const workflow = useWorkflowName(project.workflowId);
  const status = STATUS[project.status];
  const done = project.steps.filter(s => s.status === 'done' || s.status === 'changed').length;
  const open = () => go({ name: 'editor', id: project.id, step: firstReviewStep(project.steps, project.status) });
  const review = project.status === 'needs-you';
  return (
    <div className="ve-vidw" data-id={project.id} data-status={project.status}>
      <button className="ve-card ve-vid" onClick={open}>
        <span className="ve-shot">
          {project.thumb ? <img src={api.mediaUrl(project.thumb)} alt="" /> : <span className="ve-shot-none"><Icon name="film" size={22} /></span>}
          {project.channel && <span className="ve-vid-ch">{project.channel}</span>}
        </span>
        <span className="ve-vid-b">
          <b>{project.title}</b>
          <span className="ve-vid-m">
            <Pill tone={status.tone} icon={status.icon}>{job && project.status === 'importing' ? job.label : status.text}</Pill>
            <em className="ve-num">{aside(project, job && project.status === 'importing' ? Math.round(job.progress * 100) : null)}</em>
          </span>
          <span className="ve-dots" title={`${done} of ${project.steps.length} steps done`}>
            {project.steps.map(s => <i key={s.key} className={dot(s, project)} data-step={s.key} />)}
          </span>
          <span className={`ve-vid-s${review ? ' has-btn' : ''}`}>{line(project, workflow)}</span>
        </span>
      </button>
      {review && <button className="ve-btn ve-btn--s ve-vid-go" aria-label={`Review “${project.title}”`} onClick={open}>Review</button>}
      <button className="ve-vid-x" aria-label={`Remove “${project.title}”`} title="Remove" onClick={() => removeProject(project)}><Icon name="x" size={14} /></button>
    </div>
  );
}
