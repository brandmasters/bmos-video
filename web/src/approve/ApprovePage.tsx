import { useEffect, useRef, useState } from 'react';
import { clock, listWords, noteLine, whenLong, STEP_NAMES, type PlannedPost } from '@bmv/shared';
import { api, GoneError, type ApprovalView, type NewNote } from '../api';
import { ExportedVideo } from '../components/ExportedVideo';
import { Icon } from '../components/Icon';
import { Pill } from '../components/parts';
import { showToast } from '../state/toast';

type Phase = { name: 'loading' } | { name: 'gone' } | { name: 'failed' } | { name: 'ready'; view: ApprovalView };

const first = (name: string) => name.trim().split(/\s+/)[0] ?? '';
const channels = (posts: PlannedPost[]) => listWords(posts.map(p => p.channel));

/** Where and when, in the two lines under the video. */
function wherePlan(posts: PlannedPost[]): { head: string; line: string } {
  if (!posts.length) return { head: 'The team is waiting for your yes', line: 'Where it posts has not been picked yet.' };
  const at = posts[0]!.at ? new Date(posts[0]!.at) : null;
  return at
    ? { head: `Posts to ${channels(posts)} on ${whenLong(at).split(',')[0]}`, line: `${whenLong(at)}, once you approve.` }
    : { head: `Posts to ${channels(posts)} once you approve`, line: 'It goes out the moment you say yes.' };
}

/** The notes being written: each one can be pinned to where the video stands. */
function AskForChanges({ video, busy, onSend, onCancel }: { video: React.RefObject<HTMLVideoElement>; busy: boolean; onSend(notes: NewNote[]): void; onCancel(): void }) {
  const [notes, setNotes] = useState<NewNote[]>([]);
  const [text, setText] = useState('');
  const [pin, setPin] = useState(true);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { box.current?.focus(); }, []);
  // The pin follows the video, so "At 0:18" is always where it stands now.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const read = () => setAt(v.currentTime);
    read();
    v.addEventListener('timeupdate', read);
    v.addEventListener('seeked', read);
    return () => { v.removeEventListener('timeupdate', read); v.removeEventListener('seeked', read); };
  }, [video]);

  const typed = (): NewNote | null => (text.trim() ? { text: text.trim(), tOut: pin ? Math.round(at * 10) / 10 : undefined } : null);
  const add = () => {
    const note = typed();
    if (!note) return;
    setNotes(list => [...list, note]);
    setText('');
    box.current?.focus();
  };
  const all = [...notes, ...(typed() ? [typed()!] : [])];

  return (
    <div className="ve-ap-ask">
      <h2 className="ve-ap-h2">What should change</h2>
      {notes.length > 0 && (
        <ul className="ve-notes">
          {notes.map((n, i) => (
            <li key={i}>
              <div className="ve-noteb">
                {n.tOut !== undefined ? <span className="ve-notet ve-num">{clock(n.tOut)}</span> : <span className="ve-notet">Whole video</span>}
                <span>{n.text}</span>
                <button className="ve-note-x" aria-label={`Remove the note “${noteLine(n)}”`} onClick={() => setNotes(list => list.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={box} className="ve-in" rows={2} value={text} placeholder="For example: make the title bigger" aria-label="What should change"
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}
      />
      <div className="ve-ap-pin">
        <button className="ve-chip ve-chip--soft" aria-pressed={pin} onClick={() => setPin(p => !p)}>
          {pin && <Icon name="tick" size={14} />}<span className="ve-num">Pin to {clock(at)}</span>
        </button>
        <span className="ve-hs">{pin ? 'Pause the video where the change is.' : 'This note is about the whole video.'}</span>
        <button className="ve-btn ve-ap-add" disabled={!text.trim()} onClick={add}><Icon name="plus" size={14} />Add another</button>
      </div>
      <div className="ve-ap-acts">
        <button className="ve-btn ve-btn--ink ve-btn--l" disabled={busy || all.length === 0} onClick={() => onSend(all)}>{all.length > 1 ? `Send ${all.length} notes` : 'Send the note'}</button>
        <button className="ve-btn ve-btn--bare ve-btn--l" disabled={busy} onClick={onCancel}>Never mind</button>
      </div>
    </div>
  );
}

function Decision({ view, token, video, onView }: { view: ApprovalView; token: string; video: React.RefObject<HTMLVideoElement>; onView(v: ApprovalView): void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const plan = wherePlan(view.posts);

  const act = async (run: () => Promise<ApprovalView>) => {
    setBusy(true);
    try {
      onView(await run());
    } catch (err) {
      showToast(err instanceof GoneError ? 'This request was taken back while you were watching.' : 'That did not reach the editor. Check your connection, then try again.');
    } finally {
      setBusy(false);
    }
  };

  if (view.state === 'approved') {
    const at = view.posts[0]?.at ? new Date(view.posts[0].at) : null;
    const posted = view.posts.length > 0 && view.posts.every(p => p.state === 'posted');
    const waits = view.posts.filter(p => p.connected === false && p.state === 'scheduled').map(p => p.channel);
    return (
      <div className={`ve-when ${posted ? 'is-yes' : 'is-ok'}`} role="status">
        {posted ? <Pill tone="green" icon="tick">Posted</Pill> : view.posts.length ? <Pill tone="violet" icon="cal">Scheduled</Pill> : <Pill tone="green" icon="tick">Approved</Pill>}
        <h4>{at ? whenLong(at) : 'You said yes'}</h4>
        <p>{view.posts.length ? `${posted ? 'Posted to' : 'Posts to'} ${channels(view.posts)}.` : 'The team has your yes.'}{waits.length ? ` ${listWords(waits)} ${waits.length === 1 ? 'is' : 'are'} not connected yet, so it waits with the team until then.` : ''} You can close this page.</p>
      </div>
    );
  }
  if (view.state === 'changes-asked') {
    return (
      <div className="ve-when is-wait" role="status">
        <Pill icon="tick">Sent</Pill>
        <h4>Your {view.notes.length === 1 ? 'note is' : 'notes are'} with the team</h4>
        <p>Nothing goes out. They will send it again when the changes are made.</p>
        <ul className="ve-notes">{view.notes.map(n => <li key={n.id}><div className="ve-noteb">{n.tOut !== undefined ? <span className="ve-notet ve-num">{clock(n.tOut)}</span> : <span className="ve-notet">Whole video</span>}<span>{n.text}</span></div></li>)}</ul>
      </div>
    );
  }
  if (asking) return <AskForChanges video={video} busy={busy} onCancel={() => setAsking(false)} onSend={notes => void act(() => api.askForChanges(view.projectId, token, notes))} />;
  return (
    <div className="ve-when">
      <Pill tone="orange" icon="dot">Needs you</Pill>
      <h4>{plan.head}</h4>
      <p>{plan.line}</p>
      <div className="ve-ap-acts">
        <button className="ve-btn ve-btn--ink ve-btn--l" disabled={busy} onClick={() => void act(() => api.approve(view.projectId, token))}>Approve</button>
        <button className="ve-btn ve-btn--l" disabled={busy} onClick={() => setAsking(true)}>Ask for changes</button>
      </div>
    </div>
  );
}

/** The approver's page: the finished video, what was done, where it posts, and two buttons. Works on a phone. */
export function ApprovePage({ id, token }: { id: string; token: string }) {
  const [phase, setPhase] = useState<Phase>({ name: 'loading' });
  const video = useRef<HTMLVideoElement>(null);

  const load = () => {
    setPhase({ name: 'loading' });
    api.getApproval(id, token)
      .then(view => setPhase({ name: 'ready', view }))
      .catch(err => setPhase(err instanceof GoneError ? { name: 'gone' } : { name: 'failed' }));
  };
  useEffect(load, [id, token]);
  useEffect(() => { document.title = phase.name === 'ready' ? `For your yes: ${phase.view.title}` : 'Brandmasters Video Editor'; return () => { document.title = 'Brandmasters Video Editor'; }; }, [phase]);

  const view = phase.name === 'ready' ? phase.view : null;
  const name = view ? first(view.approver) : '';
  return (
    <div className="ve-ap">
      <header className="ve-ap-top"><span className="ve-brand"><img src="/kit/flower.svg" alt="" />Video</span></header>
      <main className="ve-ap-main">
        {phase.name === 'loading' && <div className="ve-note ve-ap-note"><p className="ve-sub">Opening the video</p></div>}
        {phase.name === 'gone' && (
          <div className="ve-note ve-ap-note">
            <h2>This request is not open any more</h2>
            <p>It may have been taken back, or the link is not complete. Ask whoever sent it for a new one.</p>
          </div>
        )}
        {phase.name === 'failed' && (
          <div className="ve-note ve-ap-note">
            <h2>The editor is not answering</h2>
            <p>Check your connection, then look again.</p>
            <button className="ve-btn" onClick={load}>Look again</button>
          </div>
        )}
        {view && (
          <>
            <div className="ve-ap-head">
              <h1 className="ve-ap-h1">{view.state === 'sent' ? (name ? `For your yes, ${name}` : 'For your yes') : view.state === 'approved' ? 'Approved' : 'Changes asked'}</h1>
              <p className="ve-sub">{view.title} · <span className="ve-num">{clock(view.duration)}</span></p>
            </div>
            <div className="ve-ap-grid" data-shape={view.aspect}>
              <div className="ve-ap-video">
                {view.video
                  ? <ExportedVideo ref={video} file={view.video} shape={view.aspect} label="The finished video" />
                  : <div className="ve-ap-novideo"><Icon name="film" size={22} /><span>The finished video is not here yet. Ask the team to make it again.</span></div>}
              </div>
              <div className="ve-ap-side">
                <Decision view={view} token={token} video={video} onView={v => setPhase({ name: 'ready', view: v })} />
                <section className="ve-ap-done" aria-labelledby="ve-ap-done-h">
                  <h2 className="ve-lab" id="ve-ap-done-h">What was done</h2>
                  <ul className="ve-done">
                    {view.done.map(l => <li key={l.key}><span className="ve-st"><Icon name="tick" size={13} /></span><b>{STEP_NAMES[l.key]}</b><span>{l.text}</span></li>)}
                  </ul>
                </section>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
