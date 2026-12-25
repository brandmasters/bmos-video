import { runToastAction, useToast } from '../state/toast';

export function Toast() {
  const { toast, shown } = useToast();
  return (
    <div className={`ve-toast${shown ? ' is-on' : ''}${toast?.action ? '' : ' ve-toast--plain'}`} role="status">
      <span>{toast?.text}</span>
      {toast?.action && <button className="ve-btn ve-btn--s" onClick={runToastAction} tabIndex={shown ? 0 : -1}>{toast.action.label}</button>}
    </div>
  );
}
