import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export type Tone = 'orange' | 'green' | 'violet' | 'blue' | 'pink' | 'gold' | 'red';

export function Pill({ tone, icon, children, title }: { tone?: Tone; icon?: IconName; children: ReactNode; title?: string }) {
  return (
    <span className={`ve-pill${tone ? ` ve-pill--${tone}` : ''}`} title={title}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange?: (on: boolean) => void; disabled?: boolean }) {
  return <button className="ve-sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange?.(!on)} />;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');

/** A person: their initials on a soft tint. */
export function Face({ name, small, tone = 'pink' }: { name: string; small?: boolean; tone?: Tone }) {
  return (
    <span className={`ve-face ve-face--in${small ? ' ve-face--s' : ''}`} style={{ background: `var(--${tone}-soft)`, color: 'var(--ink)' }} role="img" aria-label={name}>
      {initials(name)}
    </span>
  );
}

/** The person using the editor. */
export function YouFace({ small }: { small?: boolean }) {
  return (
    <span className={`ve-face ve-face--in${small ? ' ve-face--s' : ''}`} style={{ background: 'var(--violet-soft)', color: 'var(--violet-ink)' }} role="img" aria-label="You">
      <Icon name="person" size={small ? 13 : 17} />
    </span>
  );
}

/** The workflow's own face: the flower. */
export function WorkflowFace() {
  return <span className="ve-face ve-face--s ve-face--wf"><img src="/kit/flower.svg" alt="" /></span>;
}
