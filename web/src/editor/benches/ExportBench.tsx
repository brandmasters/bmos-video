import { useEffect, useState } from 'react';
import { clock, projectDurations, type Job, type Project } from '@bmv/shared';
import { api } from '../../api';
import { Icon } from '../../components/Icon';
import { Pill } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { adoptServer, apply } from '../../state/editor';
import { noteJob, useJob } from '../../state/jobs';
import { showToast } from '../../state/toast';
import { Who } from './Who';

const going = (job: Job | undefined): boolean => !!job && (job.state === 'queued' || job.state === 'running');
const QUALITIES = [{ height: 1080, name: '1080p' }, { height: 2160, name: '4K' }];
const SHAPES: Record<string, string> = { '16:9': 'Wide 16:9', '9:16': 'Tall 9:16', '1:1': 'Square 1:1', source: 'Same shape as the recording' };

/** While a video is being made, ask the server how far it is once a second, and take the file when it is done. */
function useExportJob(project: Project): Job | undefined {
  const job = useJob(project.id, 'export');
  const live = going(job);
  const jobId = job?.id;
  useEffect(() => {
    if (!live || !jobId) return;
    const timer = setInterval(() => { api.getJob(jobId).then(noteJob).catch(() => { /* the next tick asks again */ }); }, 1000);
    return () => clearInterval(timer);
  }, [live, jobId]);
  const state = job?.state;
  useEffect(() => {
    if (state !== 'done') return;
    api.getProject(project.id).then(adoptServer).catch(() => showToast('The video was made, but the page could not fetch it. Reload to see it.'));
  }, [state, jobId, project.id]);
  return job;
}

export function ExportBench({ project, step }: { project: Project; step: StepView }) {
  const job = useExportJob(project);
  const [starting, setStarting] = useState(false);
  const [watching, setWatching] = useState(false);
  const busy = starting || going(job);
  const { file, renderedAt } = project.export;
  const url = file ? api.mediaUrl(file) : null;
  const length = clock(projectDurations(project).out);

  const make = async () => {
    setStarting(true);
    setWatching(false);
    try {
      noteJob((await api.exportProject(project.id)).job);
    } catch {
      showToast('The video could not be started. Check that the editor is running, then try again.');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="ve-b" data-b="export">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 7 · Export <Who state={step.state} /></div>
        <h2 className="ve-h">{busy ? 'Making your video' : file ? 'Your video is ready' : 'Make the finished video'}</h2>
        <p className="ve-hs">One file with your cuts and captions in it. The recording itself is never changed.</p>
      </div>
      <div className="ve-bb">
        <div className="ve-sec">
          <div className="ve-opt">
            <span className="ve-opt-ic ve-opt-ic--blue"><Icon name="film" size={18} /></span>
            <div>
              <b>{SHAPES[project.export.aspect] ?? project.export.aspect}</b>
              <small className="ve-num">{project.export.height}p · {length}{renderedAt && !busy ? ` · made at ${new Date(renderedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</small>
            </div>
            <span className="ve-sp" />
            {busy && <Pill tone="blue" icon="dots">{job?.label || 'Starting'}</Pill>}
            {!busy && job?.state === 'failed' && <Pill tone="red" icon="warn">Did not work</Pill>}
            {!busy && url && <Pill tone="green" icon="tick">Ready</Pill>}
            {!busy && url && <button className="ve-btn ve-btn--s" onClick={() => setWatching(w => !w)}>{watching ? 'Close' : 'Play it'}</button>}
            {!busy && url && <a className="ve-btn ve-btn--s" href={url} download={`${project.title}.mp4`}><Icon name="down" size={14} />Download</a>}
          </div>
          {busy && (
            <div className="ve-exp-bar">
              <div className="ve-bar" role="progressbar" aria-label="Making the video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((job?.progress ?? 0) * 100)}>
                <i style={{ width: `${Math.round((job?.progress ?? 0) * 100)}%` }} />
              </div>
              <span className="ve-num">{Math.round((job?.progress ?? 0) * 100)}%</span>
            </div>
          )}
          {!busy && job?.state === 'failed' && <p className="ve-hs ve-exp-err">{job.error || 'Something stopped the video from being made.'} Your edits are safe. Try again.</p>}
          {!busy && url && watching && <video className="ve-exp-video" src={url} controls autoPlay playsInline />}
        </div>
        <div className="ve-sec">
          <div className="ve-lab">Quality</div>
          <div className="ve-chips">
            {QUALITIES.map(q => {
              const tooBig = q.height > 1080 && (project.media?.height ?? 0) < q.height;
              return (
                <button
                  key={q.height} className="ve-chip" aria-pressed={project.export.height === q.height} disabled={tooBig || busy}
                  title={tooBig ? 'The recording is smaller than 4K' : undefined}
                  onClick={() => project.export.height !== q.height && apply(p => ({ ...p, export: { ...p.export, height: q.height }, updatedAt: new Date().toISOString() }), `Quality: ${q.name}`, 'export')}
                >{q.name}</button>
              );
            })}
          </div>
        </div>
        <div className="ve-acts ve-sec">
          <button className="ve-btn ve-btn--ink ve-btn--l" disabled={busy} onClick={() => void make()}>{file ? 'Make it again' : 'Make the video'}</button>
          <span className="ve-hs ve-acts-s">{file ? 'Changed something since? Make it again to get the new version.' : 'This takes a moment. You can keep editing.'}</span>
        </div>
      </div>
    </div>
  );
}
