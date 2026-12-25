import { useEffect, useRef, type CSSProperties } from 'react';
import { clock, projectDurations, sourceToOut, type Project, type StepKey } from '@bmv/shared';
import { api } from '../api';
import { mixer } from '../audio/mixer';
import { Icon } from '../components/Icon';
import { player, usePlaying, useTime } from '../player/player';
import { LookLayer } from '../look/LookLayer';
import { useEditor } from '../state/editor';
import { CaptionOverlay } from './CaptionOverlay';
import { GraphicsOverlay } from './GraphicsOverlay';

function Counter({ project }: { project: Project }) {
  const { source, out } = projectDurations(project);
  const now = useTime(t => clock(Math.floor(sourceToOut(t, project.cuts, source))));
  return <div className="ve-time"><b>{now}</b> <span>/ {clock(out)}</span></div>;
}

/** The video on its dark stage: the light copy, the caption over it, and the play controls. */
export function Stage({ project, step }: { project: Project; step: StepKey }) {
  const video = useRef<HTMLVideoElement>(null);
  const playing = usePlaying();
  const media = project.media!;
  const { source, removed } = projectDurations(project);
  // While the before-and-after line is up, captions and graphics step aside so the two halves can be compared.
  const comparing = useEditor(s => s.compare) && step === 'colour';

  useEffect(() => player.attach(video.current!), []);
  useEffect(() => player.setCuts(project.cuts, source), [project.cuts, source]);
  // Music, sound effects and the cleaned voice follow the video.
  useEffect(() => mixer.mount(), []);
  useEffect(() => mixer.setProject(project), [project]);
  const listen = useEditor(s => s.listen);
  useEffect(() => mixer.setListen(listen), [listen]);

  return (
    <section className="ve-stage" aria-label="Video preview">
      <div className="ve-frame-w">
        <div className="ve-frame" style={{ '--ar': media.width / media.height } as CSSProperties}>
          <video ref={video} className="ve-video" src={api.mediaUrl(media.proxy)} playsInline preload="auto" onClick={() => player.toggle()} />
          <LookLayer project={project} video={video} comparing={comparing} />
          {!comparing && project.captions.on && <CaptionOverlay captions={project.captions} words={project.transcript?.words ?? []} step={step} />}
          {!comparing && <GraphicsOverlay project={project} step={step} />}
        </div>
      </div>
      <div className="ve-ctl">
        <button className="ve-play" aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}><Icon name={playing ? 'pause' : 'play'} size={18} /></button>
        <Counter project={project} />
        {removed >= 0.5 && <em className="ve-num">{clock(source)} before cuts</em>}
      </div>
    </section>
  );
}
