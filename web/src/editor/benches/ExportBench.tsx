import { useEffect, useState } from 'react';
import {
  clock, cropPosition, exportShape, exportSizeAllowed, framingAxis, projectDurations, scheduleChannels, shapeName, sizeName, EXPORT_SIZES, SHAPES,
  type Job, type Project, type Shape,
} from '@bmv/shared';
import { api, ConflictError, saidBy } from '../../api';
import { ExportedVideo } from '../../components/ExportedVideo';
import { Icon } from '../../components/Icon';
import { Pill, Switch } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { saveNow } from '../../state/autosave';
import { adoptServer, apply } from '../../state/editor';
import { noteJob, useJob } from '../../state/jobs';
import { showToast } from '../../state/toast';
import { Who } from './Who';

const going = (job: Job | undefined): boolean => !!job && (job.state === 'queued' || job.state === 'running');
const SHAPE_WORD: Record<Shape, string> = { '16:9': 'wide', '9:16': 'tall', '1:1': 'square' };
const SHAPE_FOR: Record<Shape, string> = { '16:9': 'LinkedIn, YouTube and websites', '9:16': 'Reels, Shorts and stories', '1:1': 'Feeds on a phone' };
const madeAt = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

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

/** The finished file of each shape. A file made before shapes were kept apart counts for the project's own shape. */
function fileOf(project: Project, shape: Shape) {
  const kept = project.export.files?.[shape];
  if (kept) return kept;
  const { file, renderedAt, files } = project.export;
  return file && renderedAt && !files && exportShape(project) === shape ? { file, renderedAt, height: undefined } : null;
}

export function ExportBench({ project, step }: { project: Project; step: StepView }) {
  const job = useExportJob(project);
  const [starting, setStarting] = useState<Shape | null>(null);
  const [watching, setWatching] = useState<Shape | null>(null);
  const shape = exportShape(project);
  const busy = !!starting || going(job);
  /** The shape being made now, or the one whose making failed. */
  const jobShape = starting ?? (job?.aspect as Shape | undefined) ?? shape;
  const length = clock(projectDurations(project).out);
  const file = fileOf(project, shape);
  // "As recorded" keeps the recording's own frame: nothing is cropped, and the file is kept under the nearest shape.
  const asRecorded = project.export.aspect === 'source';
  const axis = framingAxis(project);
  const height = exportSizeAllowed(project.media, shape, project.export.height) ? project.export.height : 1080;
  const channel = scheduleChannels(project.schedule)[0];
  const percent = Math.round((job?.progress ?? 0) * 100);

  const setExport = (patch: Partial<Project['export']>, say: string) => apply(p => ({ ...p, export: { ...p.export, ...patch }, updatedAt: new Date().toISOString() }), say, 'export');

  const make = async () => {
    setStarting(shape);
    setWatching(null);
    try {
      // The server makes the video from its own copy, so the last edits go there first.
      if (!(await saveNow())) { showToast('Your last changes could not be saved, so the video was not started. Check that the editor is running, then try again.'); return; }
      noteJob((await api.exportProject(project.id, { aspect: asRecorded ? 'source' : shape, height })).job);
    } catch (err) {
      // One video is made at a time for each project, and none while it edits itself: the server says which, in its own words.
      if (err instanceof ConflictError) showToast(`${err.said ?? 'This video is already being made.'} Nothing was lost.`);
      else showToast(saidBy(err) ?? 'The video could not be started. Check that the editor is running, then try again.');
    } finally {
      setStarting(null);
    }
  };

  return (
    <div className="ve-b" data-b="export">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 7 · Export <Who state={step.state} /></div>
        <h2 className="ve-h">{busy ? 'Making your video' : file ? (channel ? `Ready for ${channel}` : 'Your video is ready') : 'Make the finished video'}</h2>
        <p className="ve-hs">One file for each shape you make. The recording itself is never changed.</p>
      </div>
      <div className="ve-bb">
        <div className="ve-sec" role="group" aria-label="Shape">
          {SHAPES.map(s => {
            const made = fileOf(project, s);
            const making = busy && jobShape === s;
            const failed = !busy && job?.state === 'failed' && jobShape === s;
            return (
              <div key={s} className={`ve-opt ve-shape${shape === s ? ' is-sel' : ''}`} data-shape={s}>
                <span className="ve-shape-ic" aria-hidden="true"><i /></span>
                <button
                  className="ve-shape-pick" aria-pressed={shape === s} disabled={busy && shape !== s}
                  onClick={() => project.export.aspect !== s && setExport({ aspect: s }, `Shape: ${shapeName(s)}`)}
                >
                  <b>{shapeName(s)}</b>
                  <small className="ve-num">{made ? `${sizeName(made.height ?? project.export.height)} · ${length} · made at ${madeAt(made.renderedAt)}` : SHAPE_FOR[s]}</small>
                </button>
                <span className="ve-sp" />
                {making && <Pill tone="blue" icon="dots">{job?.label || 'Starting'}</Pill>}
                {failed && <Pill tone="red" icon="warn">Did not work</Pill>}
                {!making && !failed && made && <Pill tone="green" icon="tick">Ready</Pill>}
                {!making && !failed && !made && <Pill>Not made yet</Pill>}
                {!making && made && <button className="ve-btn ve-btn--s" aria-expanded={watching === s} onClick={() => setWatching(w => (w === s ? null : s))}>{watching === s ? 'Close' : 'Play it'}</button>}
                {!making && made && <a className="ve-btn ve-btn--s" href={api.mediaUrl(made.file)} download={`${project.title} ${SHAPE_WORD[s]}.mp4`} aria-label={`Download the ${SHAPE_WORD[s]} video`}><Icon name="down" size={14} />Download</a>}
                {making && (
                  <div className="ve-exp-bar">
                    <div className="ve-bar" role="progressbar" aria-label="Making the video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
                    <span className="ve-num">{percent}%</span>
                  </div>
                )}
                {failed && <p className="ve-hs ve-exp-err">{job?.error || 'Something stopped the video from being made.'} Your edits are safe. Try again.</p>}
                {!making && made && watching === s && (
                  <div className="ve-exp-play"><ExportedVideo file={made.file} shape={s} fit={cropPosition(project)} autoPlay label={`The finished ${SHAPE_WORD[s]} video`} /></div>
                )}
              </div>
            );
          })}
        </div>
        <div className="ve-two ve-two--export ve-sec">
          <div>
            <div className="ve-lab">Size</div>
            <div className="ve-chips">
              {EXPORT_SIZES.map(q => {
                const tooBig = !exportSizeAllowed(project.media, shape, q.id);
                return (
                  <button
                    key={q.id} className="ve-chip" aria-pressed={height === q.id} disabled={tooBig || busy}
                    title={tooBig ? `The recording is too small for a ${SHAPE_WORD[shape]} video in 4K` : undefined}
                    onClick={() => height !== q.id && setExport({ height: q.id }, `Size: ${q.name}`)}
                  >{q.name}</button>
                );
              })}
            </div>
          </div>
          <div>
            <div className="ve-lab">Framing</div>
            {axis ? (
              <div className="ve-opt ve-opt--flat">
                <div>
                  <b id="ve-face-l">Keep the face centred</b>
                  <small>{project.export.followFace ? 'For now this holds the middle of the picture. Following a face that moves comes later.' : 'Off. Drag the video on the right to frame it yourself.'}</small>
                </div>
                <span className="ve-sp" />
                <Switch on={!!project.export.followFace} label="Keep the face centred" disabled={busy} onChange={on => setExport({ followFace: on }, on ? 'The middle of the picture is kept' : 'Framing is yours to set')} />
              </div>
            ) : <p className="ve-hs ve-frame-fits">The whole picture fits this shape. Nothing is cropped.</p>}
          </div>
        </div>
        <div className="ve-acts ve-sec">
          <button className="ve-btn ve-btn--ink ve-btn--l" disabled={busy} onClick={() => void make()}>{file ? `Make the ${SHAPE_WORD[shape]} video again` : `Make the ${SHAPE_WORD[shape]} video`}</button>
          <span className="ve-hs ve-acts-s">{file ? 'Changed something since? Make it again to get the new version.' : 'This takes a moment. You can keep editing.'}</span>
        </div>
      </div>
    </div>
  );
}
