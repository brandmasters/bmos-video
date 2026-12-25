import { create } from 'zustand';

export interface ToastAction { label: string; run(): void }
interface Toast { text: string; action?: ToastAction; onGone?: () => void }

interface ToastState { toast: Toast | null; shown: boolean }

export const useToast = create<ToastState>(() => ({ toast: null, shown: false }));

const STAYS_MS = 5200;
let timer = 0;

/** Lets the toast leave. `finish` runs the toast's `onGone` (used to make a delayed action final). */
function leave(finish: boolean): void {
  clearTimeout(timer);
  const { toast } = useToast.getState();
  useToast.setState({ shown: false });
  if (finish) toast?.onGone?.();
}

/**
 * Shows one toast. A new toast replaces the old one, and the old one's `onGone` runs first,
 * so an action waiting for its Undo to pass is never dropped.
 */
export function showToast(text: string, action?: ToastAction, onGone?: () => void): void {
  leave(true);
  useToast.setState({ toast: { text, action, onGone }, shown: true });
  timer = window.setTimeout(() => leave(true), STAYS_MS);
}

export function runToastAction(): void {
  const { toast } = useToast.getState();
  leave(false);
  toast?.action?.run();
}

/** Makes any waiting action final now (the page is closing). */
export function settleToast(): void {
  if (useToast.getState().shown) leave(true);
}
