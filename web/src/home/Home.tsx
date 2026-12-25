import { useEffect, useRef, useState } from 'react';
import { api, type Upload } from '../api';
import { Pill } from '../components/parts';
import { filterOf, refreshProjects, setFilter, useHome, type HomeFilter } from '../state/home';
import { useJobs } from '../state/jobs';
import { useLibrary } from '../state/library';
import { showToast } from '../state/toast';
import { DropZone } from './DropZone';
import { VideoCard } from './VideoCard';
import { WorkflowPicker } from './WorkflowPicker';

function useProjectList() {
  const tick = useJobs(s => s.projectTick);
  // A finished job changes a card's status, so the list is read again.
  const finished = useJobs(s => Object.values(s.jobs).filter(j => j.state === 'done' || j.state === 'failed').length);
  useEffect(() => { void refreshProjects(); }, [tick, finished]);
  const { projects, failed, leaving, filter } = useHome();
  return { projects: projects?.filter(p => !leaving.includes(p.id)) ?? null, failed, filter };
}

const FILTERS: { id: HomeFilter; name: string; none: string }[] = [
  { id: 'all', name: 'All', none: '' },
  { id: 'editing-itself', name: 'Editing itself', none: 'No video is editing itself right now.' },
  { id: 'needs-you', name: 'Needs you', none: 'Nothing needs you right now.' },
  { id: 'scheduled', name: 'Scheduled', none: 'No video is scheduled yet. A video is scheduled when it is approved.' },
  { id: 'posted', name: 'Posted', none: 'No video has been posted yet.' },
];

function YourVideos() {
  const { projects, failed, filter } = useProjectList();
  const count = (id: HomeFilter) => projects?.filter(p => id === 'all' || filterOf(p.status) === id).length ?? 0;
  const shown = projects?.filter(p => filter === 'all' || filterOf(p.status) === filter) ?? [];
  const [making, setMaking] = useState(false);
  const needs = projects?.filter(p => p.status === 'needs-you').length ?? 0;

  const trySample = async () => {
    setMaking(true);
    try {
      await api.createSample();
      await refreshProjects();
    } catch {
      showToast('The sample video could not be made. Check that the editor is running, then try again.');
    } finally {
      setMaking(false);
    }
  };

  return (
    <>
      <div className="ve-h2row">
        <h2 className="ve-h2">Your videos {needs > 0 && <Pill tone="orange">{needs === 1 ? '1 needs you' : `${needs} need you`}</Pill>}</h2>
        {projects && projects.length > 0 && (
          <div className="ve-chips ve-filters" role="group" aria-label="Show">
            {FILTERS.map(f => (
              <button key={f.id} className="ve-chip ve-chip--f" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.name}<span className="ve-num">{count(f.id)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {projects === null && !failed && <p className="ve-sub ve-quiet">Looking for your videos</p>}
      {projects === null && failed && (
        <div className="ve-card ve-empty">
          <b>The editor is not answering</b>
          <p>Start it on this computer, then look again.</p>
          <button className="ve-btn" onClick={() => void refreshProjects()}>Look again</button>
        </div>
      )}
      {projects?.length === 0 && (
        <div className="ve-card ve-empty">
          <b>No videos yet</b>
          <p>Drop one above, or try the editor on a short sample.</p>
          <button className="ve-btn" disabled={making} onClick={() => void trySample()}>{making ? 'Getting the sample ready' : 'Try the sample video'}</button>
        </div>
      )}
      {shown.length > 0 && <div className="ve-vids">{shown.map(p => <VideoCard key={p.id} project={p} />)}</div>}
      {projects && projects.length > 0 && shown.length === 0 && (
        <div className="ve-card ve-empty ve-empty--f">
          <p>{FILTERS.find(f => f.id === filter)?.none}</p>
          <button className="ve-btn" onClick={() => setFilter('all')}>Show all videos</button>
        </div>
      )}
    </>
  );
}

export function Home() {
  const workflows = useLibrary(s => s.workflows);
  const [picked, setPicked] = useState(workflows[0]?.id ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const upload = useRef<Upload | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const workflow = workflows.find(w => w.id === picked) ?? workflows[0];

  useEffect(() => () => upload.current?.cancel(), []);

  const start = async () => {
    if (!file) { picker.current?.click(); return; }
    setProgress(0);
    upload.current = api.upload(file, { workflowId: workflow?.id }, setProgress);
    try {
      await upload.current.done;
      setFile(null);
      showToast(workflow ? `Your video is in. ${workflow.name} is editing it below.` : 'Your video is in. It is getting ready below.');
      await refreshProjects();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) showToast('The video did not arrive. Check that the editor is running, then try again.');
    } finally {
      upload.current = null;
      setProgress(null);
    }
  };

  return (
    <main className="ve-screen ve-screen--scroll">
      <div className="ve-wrap">
        <h1 className="ve-h1">Drop a video, pick a workflow.</h1>
        <p className="ve-sub">The video edits itself. You step in wherever you like.</p>
        <div className="ve-hero">
          <DropZone
            file={file} progress={progress} pickerRef={picker} onFile={setFile}
            onWrongFile={() => showToast('That is not a video. Try an MP4 or MOV file.')}
            onStop={() => upload.current?.cancel()}
          />
          <div className="ve-pick">
            <WorkflowPicker workflows={workflows} picked={workflow?.id ?? ''} onPick={setPicked} />
            <div className="ve-pick-go">
              <button className="ve-btn ve-btn--ink ve-btn--l" disabled={progress !== null} onClick={() => void start()}>
                {file && workflow ? `Edit it with ${workflow.name}` : 'Choose a video'}
              </button>
              <span>{file ? 'It comes back to you for a yes.' : workflow ? `${workflow.steps.filter(x => x.on).length} steps, then it comes back to you.` : 'Save a workflow first.'}</span>
            </div>
          </div>
        </div>
        <YourVideos />
      </div>
    </main>
  );
}
