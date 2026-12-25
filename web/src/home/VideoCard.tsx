import { clock, type ProjectStatus, type StepStatus } from '@bmv/shared';
import { api, type ProjectSummary } from '../api';
import { Icon, type IconName } from '../components/Icon';
import { Pill, type Tone } from '../components/parts';
import { removeProject } from '../state/home';
import { useLiveJob } from '../state/jobs';
import { go } from '../state/router';

const STATUS: Record<ProjectStatus, { tone?: Tone; icon: IconName; text: string }> = {
  importing: { tone: 'blue', icon: 'dots', text: 'Getting ready' },
  'editing-itself': { tone: 'blue', icon: 'dots', text: 'Editing itself' },
  'needs-you': { tone: 'orange', icon: 'dot', text: 'Needs you' },
  scheduled: { tone: 'violet', icon: 'cal', text: 'Scheduled' },
  posted: { tone: 'green', icon: 'tick', text: 'Posted' },
  draft: { icon: 'clock', text: 'Draft' },
  failed: { tone: 'red', icon: 'warn', text: 'Did not work' },
};

const DOT: Partial<Record<StepStatus, string>> = { done: 'g', changed: 'g', 'needs-you': 'o', review: 'o', working: 'b' };

export function VideoCard({ project }: { project: ProjectSummary }) {
  const job = useLiveJob(project.id);
  const status = STATUS[project.status];
  const done = project.steps.filter(s => s.status === 'done' || s.status === 'changed').length;
  return (
    <div className="ve-vidw">
      <button className="ve-card ve-vid" onClick={() => go({ name: 'editor', id: project.id, step: 'cut' })}>
        <span className="ve-shot">
          {project.thumb ? <img src={api.mediaUrl(project.thumb)} alt="" /> : <span className="ve-shot-none"><Icon name="film" size={22} /></span>}
        </span>
        <span className="ve-vid-b">
          <b>{project.title}</b>
          <span className="ve-vid-m">
            <Pill tone={status.tone} icon={status.icon}>{job ? job.label : status.text}</Pill>
            <em className="ve-num">{job ? `${Math.round(job.progress * 100)}%` : clock(project.duration)}</em>
          </span>
          <span className="ve-dots" title={`${done} of ${project.steps.length} steps done`}>
            {project.steps.map(s => <i key={s.key} className={DOT[s.status]} />)}
          </span>
        </span>
      </button>
      <button className="ve-vid-x" aria-label={`Remove “${project.title}”`} title="Remove" onClick={() => removeProject(project)}><Icon name="x" size={14} /></button>
    </div>
  );
}
