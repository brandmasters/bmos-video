import { fillerWords, projectDurations, removedWordIds, type CutReason, type Project } from '@bmv/shared';
import { Icon } from '../../components/Icon';
import { Face } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { LONG_PAUSE, plural, removedLong } from '../../lib/words';
import { useEditor } from '../../state/editor';
import { cutSelection, putBack, putBackSelection, removeAllFillers, removeRetakes, selectionState, shortenAllSilences } from '../actions';
import { Script } from './Script';
import { Who } from './Who';

interface ChipProps {
  /** How many of this kind the video has in all. */
  total: number;
  /** How many are still in the video. */
  left: number;
  /** How many cuts of this kind exist. */
  cut: number;
  one: string;
  many: string;
  onRemove(): void;
  onPutBack(): void;
}

/** One of the three one-click chips: green with "Put back" when done, a quiet button when there is something to remove. */
function Chip({ total, left, cut, one, many, onRemove, onPutBack }: ChipProps) {
  if (total === 0) return <span className="ve-pill ve-pill--l">No {many}</span>;
  if (cut > 0 && left === 0) {
    return (
      <span className="ve-tog">
        <Icon name="tick" size={14} /><span>{plural(cut, one, many)}</span>
        <button onClick={onPutBack}>Put back</button>
      </span>
    );
  }
  if (left === 0) return <span className="ve-pill ve-pill--l">No {many} left</span>;
  return <button className="ve-btn ve-btn--s ve-chipbtn" onClick={onRemove}>Remove {many}</button>;
}

function Chips({ project }: { project: Project }) {
  const words = project.transcript?.words ?? [];
  const gone = removedWordIds(words, project.cuts, project.media?.duration ?? 0);
  const count = (reason: CutReason) => project.cuts.filter(c => c.reason === reason);
  const fillers = fillerWords(project);
  const pauses = (project.transcript?.silences ?? []).filter(s => s.end - s.start > LONG_PAUSE);
  const shortened = new Set(project.cuts.map(c => c.silenceId));
  const activeGroups = new Set(project.cuts.map(c => c.takeGroupId));
  return (
    <div className="ve-togs">
      <Chip
        one="filler" many="fillers" total={fillers.length} left={fillers.filter(w => !gone.has(w.id)).length}
        cut={count('filler').reduce((n, c) => n + (c.wordIds?.length ?? 0), 0)}
        onRemove={removeAllFillers} onPutBack={() => putBack('filler', 'Fillers put back')}
      />
      <Chip
        one="silence" many="silences" total={pauses.length} left={pauses.filter(s => !shortened.has(s.id)).length} cut={count('silence').length}
        onRemove={shortenAllSilences} onPutBack={() => putBack('silence', 'Silences put back')}
      />
      <Chip
        one="retake" many="retakes" total={project.takeGroups.length} left={project.takeGroups.filter(g => !activeGroups.has(g.id)).length} cut={count('retake').length}
        onRemove={removeRetakes} onPutBack={() => putBack('retake', 'Retakes put back')}
      />
    </div>
  );
}

function SpeakerBar({ project }: { project: Project }) {
  const sel = useEditor(s => s.sel);
  const { live, cut } = selectionState(project, sel);
  const picked = live.length + cut.length;
  return (
    <div className="ve-spk">
      <Face name={project.speaker.name} />{project.speaker.name}
      {project.speaker.role && <span>{project.speaker.role}</span>}
      <em>{picked ? `${picked} selected` : 'Click a word to jump. Shift-click to select more.'}</em>
      {live.length > 0 && <button className="ve-btn ve-btn--s" onClick={cutSelection}>Cut <span className="ve-kbd">Del</span></button>}
      {cut.length > 0 && <button className="ve-btn ve-btn--s" onClick={putBackSelection}>Put back</button>}
    </div>
  );
}

export function CutBench({ project, step }: { project: Project; step: StepView }) {
  const removed = Math.round(projectDurations(project).removed);
  return (
    <div className="ve-b" data-b="cut">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 1 · Cut <Who state={step.state} /></div>
        <h2 className="ve-h ve-num">{removed ? `${removedLong(removed)} removed` : 'Nothing removed yet'}</h2>
        <Chips project={project} />
      </div>
      <div className="ve-bb">
        <SpeakerBar project={project} />
        {project.transcript?.words.length
          ? <Script project={project} />
          : <p className="ve-hs ve-nowords">No speech was heard in this video, so there is no script. You can still cut it on the timeline below.</p>}
      </div>
    </div>
  );
}
