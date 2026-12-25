/** Our own 1.75px line icons, drawn in the approved design. */
const PATHS = {
  tick: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.750"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
  cal: '<rect x="4" y="5.500" width="16" height="14.500" rx="3"/><path d="M4 10.500h16M8.500 3.500v4M15.500 3.500v4"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
  play: '<path d="M8 5.500v13l11-6.500z" fill="currentColor"/>',
  pause: '<path d="M8 5.500v13M16 5.500v13" stroke-width="3"/>',
  undo: '<path d="M8.500 8.500H15a4.500 4.500 0 010 9H9"/><path d="M11.500 5l-3.500 3.500 3.500 3.500"/>',
  split: '<path d="M12 3.500v17"/><path d="M8 8l-3.500 4L8 16M16 8l3.500 4L16 16"/>',
  scissors: '<circle cx="6.500" cy="7" r="2.500"/><circle cx="6.500" cy="17" r="2.500"/><path d="M8.700 8.300L20 17M8.700 15.700L20 7"/>',
  plus: '<path d="M12 5.500v13M5.500 12h13"/>',
  minus: '<path d="M5.500 12h13"/>',
  up: '<path d="M12 16V5M7.500 9.500L12 5l4.500 4.500M5 19.500h14"/>',
  arrow: '<path d="M4.500 12h15M14 6.500l5.500 5.500-5.500 5.500"/>',
  sun: '<circle cx="12" cy="12" r="3.750"/><path d="M12 3.500v2M12 18.500v2M3.500 12h2M18.500 12h2M6 6l1.400 1.400M16.600 16.600L18 18M6 18l1.400-1.400M16.600 7.400L18 6"/>',
  film: '<rect x="4" y="5.500" width="16" height="13" rx="3"/><path d="M10.500 9.500v5l4-2.500z"/>',
  type: '<path d="M5.500 7V5.500h13V7M12 5.500v13M9.500 18.500h5"/>',
  flower: '<circle cx="12" cy="12" r="2.500"/><path d="M12 9.500V4.500M12 19.500v-5M9.500 12h-5M19.500 12h-5"/>',
  duck: '<path d="M3.500 8h4l2.500 8h4l2.500-8h4"/>',
  hit: '<path d="M13 3.500L6 13.500h5l-1 7 7-10h-5z"/>',
  lr: '<path d="M9 8l-4 4 4 4M15 8l4 4-4 4"/>',
  dots: '<circle cx="7" cy="12" r="1.300" fill="currentColor"/><circle cx="12" cy="12" r="1.300" fill="currentColor"/><circle cx="17" cy="12" r="1.300" fill="currentColor"/>',
  lock: '<rect x="6" y="11" width="12" height="8.500" rx="2.500"/><path d="M8.500 11V8.500a3.500 3.500 0 017 0V11"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  redo: '<path d="M15.5 8.500H9a4.500 4.500 0 000 9h6"/><path d="M12.500 5l3.500 3.500-3.500 3.500"/>',
  down: '<path d="M12 4.500v11M7.500 11l4.500 4.500 4.500-4.500M5 19.500h14"/>',
  key: '<circle cx="8.500" cy="15.500" r="3.500"/><path d="M11 13l7.500-7.500M15.500 8.500l2 2M18 6l1.500 1.500"/>',
  person: '<circle cx="12" cy="9" r="3.500"/><path d="M5.500 19.500c.8-3.400 3.400-5 6.500-5s5.700 1.600 6.500 5"/>',
  warn: '<path d="M12 4.500l8.500 14.500h-17z"/><path d="M12 10.500v4M12 17.200v.1"/>',
  mic: '<rect x="9" y="3.500" width="6" height="10.500" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0013 0M12 18v2.500"/>',
  note: '<path d="M9.500 17.500V6l9-2v11.500"/><circle cx="7" cy="17.500" r="2.500"/><circle cx="16" cy="15.500" r="2.500"/>',
  trash: '<path d="M5 7.500h14M10 7.500V5h4v2.500M7 7.500l.800 11.500h8.400l.800-11.500"/>',
  copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2.500"/><path d="M15.500 5.500v-1h-11v11h1"/>',
  pen: '<path d="M5 19l1-4L16 5l3 3L9 18z"/>',
  loop: '<path d="M7 7.500h8.500a3.500 3.500 0 013.500 3.500v1M17 16.500H8.500A3.500 3.500 0 015 13v-1"/><path d="M9.500 5L7 7.500 9.500 10M14.500 14l2.500 2.500-2.500 2.500"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}
