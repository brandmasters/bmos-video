import { useRef, useState, type DragEvent } from 'react';
import { Icon } from '../components/Icon';

const megabytes = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name);

interface Props {
  file: File | null;
  /** 0..1 while the video is on its way to the server. */
  progress: number | null;
  onFile(file: File): void;
  onWrongFile(): void;
  onStop(): void;
  pickerRef: React.RefObject<HTMLInputElement>;
}

/** The big drop target on Home. Drop a file on it, or click it to choose one. */
export function DropZone({ file, progress, onFile, onWrongFile, onStop, pickerRef }: Props) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  const take = (f: File | undefined) => { if (f) { if (isVideo(f)) onFile(f); else onWrongFile(); } };
  const drag = (e: DragEvent, delta: number) => {
    e.preventDefault();
    depth.current = Math.max(0, depth.current + delta);
    setOver(depth.current > 0);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    depth.current = 0;
    setOver(false);
    take(e.dataTransfer.files[0]);
  };

  if (file && progress !== null) {
    const percent = Math.round(progress * 100);
    return (
      <div className="ve-drop is-file" role="group" aria-label="Sending your video">
        <span className="ve-drop-ic"><Icon name="up" size={26} /></span>
        <b>{file.name}</b>
        <span className="ve-num">{percent < 100 ? `Sending it over, ${percent}%` : 'Almost there'}</span>
        <div className="ve-bar ve-drop-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
        <button className="ve-link" onClick={onStop}>Stop</button>
      </div>
    );
  }

  return (
    <>
      <button
        className={`ve-drop${over ? ' is-over' : ''}${file ? ' is-file' : ''}`}
        onClick={() => pickerRef.current?.click()}
        onDragEnter={e => drag(e, 1)} onDragLeave={e => drag(e, -1)} onDragOver={e => e.preventDefault()} onDrop={drop}
      >
        <span className="ve-drop-ic"><Icon name={file ? 'tick' : 'up'} size={26} /></span>
        <b>{file ? file.name : 'Drop a video here'}</b>
        <span>{file ? `${megabytes(file.size)}. Now pick a workflow.` : 'Or click to choose one. Phone footage is fine.'}</span>
        <span className="ve-line10" aria-hidden="true"><i>Cut</i><i>Voice</i><i>Colour</i><i>Graphics</i><i>Captions</i><i>Music</i><i>and 4 more, done for you</i></span>
      </button>
      <input
        ref={pickerRef} type="file" accept="video/*,.mkv" hidden aria-label="Choose a video"
        onChange={e => { take(e.target.files?.[0]); e.target.value = ''; }}
      />
    </>
  );
}
