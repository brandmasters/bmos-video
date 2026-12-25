import { useEffect } from 'react';
import type { Project, StepKey } from '@bmv/shared';
import { BUILT, stepViews, type StepView } from '../lib/steps';
import { closeProject, openProject, reopenProject, useEditor } from '../state/editor';
import { useJob, useJobs } from '../state/jobs';
import { useLibrary } from '../state/library';
import { go } from '../state/router';
import { ApprovalBench } from './benches/ApprovalBench';
import { CaptionsBench } from './benches/CaptionsBench';
import { ColourBench } from './benches/ColourBench';
import { CutBench } from './benches/CutBench';
import { ExportBench } from './benches/ExportBench';
import { GraphicsBench } from './benches/GraphicsBench';
import { MusicBench } from './benches/MusicBench';
import { SoonBench } from './benches/SoonBench';
import { VoiceBench } from './benches/VoiceBench';
import { Stage } from './Stage';
import { StepRail } from './StepRail';
import { Timeline } from './timeline/Timeline';
import { useShortcuts } from './useShortcuts';

function Bench({ project, step }: { project: Project; step: StepView }) {
  if (!BUILT.has(step.key)) return <SoonBench step={step} />;
  switch (step.key) {
    case 'voice': return <VoiceBench project={project} step={step} />;
    case 'music': return <MusicBench project={project} step={step} />;
    case 'colour': return <ColourBench project={project} step={step} />;
    case 'graphics': return <GraphicsBench project={project} step={step} />;
    case 'captions': return <CaptionsBench project={project} step={step} />;
    case 'export': return <ExportBench project={project} step={step} />;
    case 'approval': return <ApprovalBench project={project} step={step} />;
    default: return <CutBench project={project} step={step} />;
  }
}

function Workspace({ project, step }: { project: Project; step: StepKey }) {
  useShortcuts();
  const exportJob = useJob(project.id, 'export');
  const looks = useLibrary(s => s.looks);
  const steps = stepViews(project, exportJob, looks);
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

/** A video that is still being imported: say what is happening, and open it by itself when it is done. */
function GettingReady({ id, title, stopped }: { id: string; title: string; stopped: boolean }) {
  const job = useJob(id, 'import');
  const changed = useJobs(s => (s.changedProject === id ? s.projectTick : 0));
  const done = job?.state === 'done';
  useEffect(() => { if (done || changed) void reopenProject(id); }, [done, changed, id]);
  const percent = Math.round((job?.progress ?? 0) * 100);
  const failed = stopped || job?.state === 'failed';
  return (
    <div className="ve-center">
      <div className="ve-note">
        <h2>{failed ? 'This video did not come through' : 'Getting your video ready'}</h2>
        <p>{failed ? `${job?.error || 'Something stopped it from coming in.'} Remove it on Home and drop it again.` : `“${title}”. ${job?.label ?? 'Starting'}.`}</p>
        {!failed && <div className="ve-bar" role="progressbar" aria-label="Getting ready" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>}
      </div>
    </div>
  );
}

export function Editor({ id, step }: { id: string; step: StepKey }) {
  const phase = useEditor(s => (s.id === id ? s.phase : 'loading'));
  const project = useEditor(s => (s.id === id ? s.history?.present : undefined));
  useEffect(() => { void openProject(id); }, [id]);
  useEffect(() => closeProject, []);

  return (
    <main className="ve-screen ve-screen--editor">
      {phase === 'ready' && project?.media && <Workspace project={project} step={step} />}
      {phase === 'getting-ready' && project && <GettingReady id={id} title={project.title} stopped={project.status === 'failed'} />}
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
