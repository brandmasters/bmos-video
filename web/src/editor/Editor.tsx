import { useEffect } from 'react';
import { runProgress, STEP_NAMES, type Project, type StepKey } from '@bmv/shared';
import { stepViews, type StepView } from '../lib/steps';
import { closeProject, openProject, recheckProject, refreshFromServer, useEditor } from '../state/editor';
import { useJob, useJobs } from '../state/jobs';
import { useLibrary } from '../state/library';
import { go } from '../state/router';
import { moveLocalTracks, sweepDroppedTracks } from './audioActions';
import { ApprovalBench } from './benches/ApprovalBench';
import { CaptionsBench } from './benches/CaptionsBench';
import { ColourBench } from './benches/ColourBench';
import { CutBench } from './benches/CutBench';
import { ExportBench } from './benches/ExportBench';
import { GraphicsBench } from './benches/GraphicsBench';
import { MusicBench } from './benches/MusicBench';
import { RepurposeBench } from './benches/RepurposeBench';
import { ScheduleBench } from './benches/ScheduleBench';
import { VoiceBench } from './benches/VoiceBench';
import { Stage } from './Stage';
import { StepRail } from './StepRail';
import { Timeline } from './timeline/Timeline';
import { useShortcuts } from './useShortcuts';

function Bench({ project, step }: { project: Project; step: StepView }) {
  switch (step.key) {
    case 'voice': return <VoiceBench project={project} step={step} />;
    case 'music': return <MusicBench project={project} step={step} />;
    case 'colour': return <ColourBench project={project} step={step} />;
    case 'graphics': return <GraphicsBench project={project} step={step} />;
    case 'captions': return <CaptionsBench project={project} step={step} />;
    case 'export': return <ExportBench project={project} step={step} />;
    case 'approval': return <ApprovalBench project={project} step={step} />;
    case 'schedule': return <ScheduleBench project={project} step={step} />;
    case 'repurpose': return <RepurposeBench project={project} step={step} />;
    default: return <CutBench project={project} step={step} />;
  }
}

function Workspace({ project, step }: { project: Project; step: StepKey }) {
  useShortcuts();
  const exportJob = useJob(project.id, 'export');
  const looks = useLibrary(s => s.looks);
  const steps = stepViews(project, exportJob, looks);
  // The server changed this video (a file was made, someone approved, a post went out): take its parts.
  const changed = useJobs(s => s.changedAt[project.id] ?? 0);
  useEffect(() => { if (changed) void refreshFromServer(project.id); }, [changed, project.id]);
  const current = steps.find(s => s.key === step)!;
  return (
    <>
      <StepRail steps={steps} current={step} onPick={key => go({ name: 'editor', id: project.id, step: key })} />
      <div className="ve-work">
        <section className="ve-bench" aria-label={`${current.name} bench`}><Bench project={project} step={current} /></section>
        <Stage project={project} step={step} />
      </div>
      <Timeline project={project} step={step} />
    </>
  );
}

/** A video that is still coming in, or editing itself: say how far it is, and open it by itself when it is done. */
function GettingReady({ project }: { project: Project }) {
  const id = project.id;
  const job = useJob(id, 'import');
  const changed = useJobs(s => s.changedAt[id] ?? 0);
  const done = job?.state === 'done';
  useEffect(() => { if (done || changed) void recheckProject(id); }, [done, changed, id]);
  const editing = project.status === 'editing-itself';
  const run = runProgress(project.steps);
  const percent = editing ? Math.round(((run.at - 1) / Math.max(1, run.of)) * 100) : Math.round((job?.progress ?? 0) * 100);
  const failed = project.status === 'failed' || job?.state === 'failed';
  return (
    <div className="ve-center">
      <div className="ve-note" role="status">
        <h2>{failed ? 'This video did not come through' : editing ? 'This video is editing itself' : 'Getting your video ready'}</h2>
        <p>{failed ? `${job?.error || 'Something stopped it from coming in.'} Remove it on Home and drop it again.`
          : editing ? `“${project.title}”. Step ${run.at} of ${run.of}${run.current ? `, ${STEP_NAMES[run.current.key]}` : ''}. It opens here when it needs you.`
          : `“${project.title}”. ${job?.label ?? 'Starting'}.`}</p>
        {!failed && <div className="ve-bar" role="progressbar" aria-label={editing ? 'Editing itself' : 'Getting ready'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>}
      </div>
    </div>
  );
}

export function Editor({ id, step }: { id: string; step: StepKey }) {
  const phase = useEditor(s => (s.id === id ? s.phase : 'loading'));
  const project = useEditor(s => (s.id === id ? s.history?.present : undefined));
  useEffect(() => { void openProject(id); }, [id]);
  // Tracks that were removed or swapped are deleted when the video is left, or the page is. (Declared before the
  // effect that closes the project, so on the way out the document is still there to check against.)
  useEffect(() => {
    const leaving = () => sweepDroppedTracks(true);
    addEventListener('pagehide', leaving);
    return () => { removeEventListener('pagehide', leaving); sweepDroppedTracks(); };
  }, [id]);
  useEffect(() => closeProject, []);
  // A track from before music was uploaded is moved to the server once, so the finished video has it.
  useEffect(() => { if (phase === 'ready') void moveLocalTracks(id); }, [phase, id]);

  return (
    <main className="ve-screen ve-screen--editor">
      {phase === 'ready' && project?.media && <Workspace project={project} step={step} />}
      {phase === 'getting-ready' && project && <GettingReady project={project} />}
      {phase === 'loading' && <div className="ve-center"><p className="ve-sub">Opening your video</p></div>}
      {phase === 'missing' && (
        <div className="ve-center">
          <div className="ve-note">
            <h2>This video is not here any more</h2>
            <p>It may have been removed, or the editor is not running.</p>
            <button className="ve-btn" onClick={() => go({ name: 'home' })}>Back to your videos</button>
          </div>
        </div>
      )}
    </main>
  );
}
