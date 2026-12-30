/** Small line icons in the colour of the text next to them (UI-070). Drawn for this app on a 16 × 16 grid. */
const PATHS = {
  // Documents
  home: 'M2 7.5 8 2.5l6 5M3.5 6.5v7h9v-7M6.5 13.5v-4h3v4',
  server: 'M2.5 2.5h11v4.5h-11zM2.5 9h11v4.5h-11zM5 4.75h.01M5 11.25h.01M8 4.75h3M8 11.25h3',
  mail: 'M1.5 3.5h13v9h-13zM1.5 4.5 8 9l6.5-4.5',
  code: 'M5 4.5 1.5 8 5 11.5M11 4.5 14.5 8 11 11.5M9.25 3l-2.5 10',
  // Object types
  queues: 'M8 2 14 5 8 8 2 5zM2 8l6 3 6-3M2 11l6 3 6-3',
  channels: 'M2 5.25h11.5M10.75 2.5l2.75 2.75L10.75 8M14 10.75H2.5M5.25 8 2.5 10.75l2.75 2.75',
  listeners: 'M8 7a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM5.2 10.8a4 4 0 0 1 0-5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.1 12.9a7 7 0 0 1 0-9.8M12.9 3.1a7 7 0 0 1 0 9.8',
  // Actions
  browse: 'M1.5 8C3 5 5.3 3.5 8 3.5S13 5 14.5 8C13 11 10.7 12.5 8 12.5S3 11 1.5 8zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  put: 'M14.5 7.5v-4h-13v9h7M1.5 4.5 8 9l4-2.75M12.5 9.5v5M10 12h5',
  delete: 'M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.75 7v4M9.25 7v4',
  forward: 'M14.5 7V3.5h-13v9H8M1.5 4.5 8 9l4-2.75M9.5 11.5H15M12.75 9.25 15 11.5l-2.25 2.25',
  export: 'M2 2.5h12v11H2zM2 6h12M2 9.75h12M6 6v7.5',
  unload: 'M8 2v7.5M4.75 6.5 8 9.75l3.25-3.25M2.5 10.5v3h11v-3',
  load: 'M8 9.75V2.25M4.75 5.5 8 2.25l3.25 3.25M2.5 10.5v3h11v-3',
  columns: 'M2 2.5h12v11H2zM6 2.5v11M10 2.5v11',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.25 10.25l3.5 3.5',
  refresh: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.7M13.5 2.25V5.7h-3.45',
  reload: 'M2 3.5h12M2 7h5M2 10.5h4M14 10.75a2.9 2.9 0 1 1-.85-2.05l.85.85M14 7.5v2.05h-2.05',
  start: 'M4.5 2.75v10.5L13 8z',
  stop: 'M3.5 3.5h9v9h-9z',
  lock: 'M3 7.25h10v6.25H3zM5.25 7.25V5a2.75 2.75 0 0 1 5.5 0v2.25',
  unlock: 'M3 7.25h10v6.25H3zM5.25 7.25V5a2.75 2.75 0 0 1 5.3-1',
  // Statuses
  unplugged: 'M5.75 3v3M10.25 3v3M4 6h8v2a4 4 0 0 1-5 3.87M8 12v2.5M2 2l12 12',
  ok: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM5.25 8.25l2 2 3.5-4',
  warning: 'M8 2.25 14.5 13.5h-13zM8 6.5v3.25M8 11.6h.01',
  busy: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 4.75V8l2.25 1.5',
  stopped: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM6 6h4v4H6z',
  working: 'M8 2a6 6 0 1 1-6 6',
  idle: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM5.5 8h5',
};

export type IconName = keyof typeof PATHS;

/** Always next to a text, so screen readers skip it. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
