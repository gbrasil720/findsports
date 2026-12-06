/**
 * Cartola do Houdini: copa, faixa, aba curvada e a estrela. Faixa e estrela
 * levam `.hd-spark` (acid no escuro, vermelho no claro).
 */
/** A marca do redesign: o anel com o ponto vermelho. */
export function RingMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="10.6"
        cy="10.6"
        r="7.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
      />
      <circle cx="17.6" cy="17.6" r="4.2" fill="var(--hd-live)" />
    </svg>
  )
}

export function HatIcon({
  size = 24,
  sparkle = true
}: {
  size?: number
  sparkle?: boolean
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M7 4.5c0-.8 2.2-1.5 5-1.5s5 .7 5 1.5L16.4 12.5H7.6Z" />
      <path className="hd-spark" d="M7.6 12.9H16.4L16.1 16.1H7.9Z" />
      <path d="M2.5 16.4c0-.9 1-1.2 2.2-.9 2 .5 4.4.8 7.3.8s5.3-.3 7.3-.8c1.2-.3 2.2 0 2.2.9 0 1.6-4.3 3.3-9.5 3.3S2.5 18 2.5 16.4Z" />
      {sparkle ? (
        <path
          className="hd-spark"
          d="M20 1.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6Z"
        />
      ) : null}
    </svg>
  )
}

export const ICON_PATHS = {
  home: 'M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z',
  users:
    'M5.5 7.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18.5 14.5c1.7.8 3 2.6 3 5.5',
  wand: 'M4 20 L15 9 M17 3v4 M15 5h4 M20 10v2 M19 11h2',
  ghost:
    'M5 20V11a7 7 0 0 1 14 0v9l-2.3-1.7L14.3 20 12 18.3 9.7 20l-2.4-1.7zM9.5 10.5v1M14.5 10.5v1',
  store: 'M3 9 L5 4 H19 L21 9 M4 9 V20 H20 V9 M9 20 V14 H15 V20',
  cal: 'M4 5h16v15H4Z M4 9h16 M8 3v4 M16 3v4',
  hourglass:
    'M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9',
  pulse: 'M3 12h4l2-6 4 12 2-6h6',
  book: 'M5 18V6a2 2 0 0 1 2-2h11v14H7a2 2 0 0 0-2 2 2 2 0 0 0 2 2h11M9 8h5',
  chart: 'M3 20h18M6 16v-4M11 16V7M16 16v-6M20.5 16V4',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  beer: 'M5 8h10v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1zM15 11h2.5a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5H15M8.5 12v5M11.5 12v5M5 8a2.5 2.5 0 0 1 2.5-3.5A3 3 0 0 1 12.5 4a2.5 2.5 0 0 1 2.5 4',
  screen:
    'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM8 21h8M9 3l3 3 3-3',
  megaphone: 'M4 10v4h3l8 4V6l-8 4zM18.5 9a4 4 0 0 1 0 6M7 14l1.5 5H11l-1-4.5',
  week: 'M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
  sliders:
    'M4 8h9M17 8h3M4 16h3M11 16h9M12.5 8a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M6.5 16a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  history: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4M12 8v4l3 2',
  warn: 'M12 3 L22 20 H2 Z M12 10 V14 M12 17 V17.5',
  check: 'M5 12 L10 17 L19 7',
  mask: 'M3 6c3 1 6 1 9 0s6-1 9 0c0 6-3 11-9 11S3 12 3 6Z M8 10h2 M14 10h2',
  vanish: 'M12 3a9 9 0 1 0 0 18 M12 3a9 9 0 0 1 0 18 M3 12h4 M17 12h4',
  back: 'M9 14 L4 9 L9 4 M4 9h11a5 5 0 0 1 0 10h-3',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  doc: 'M5 3h10l4 4v14H5Z M9 12h6 M9 16h6 M9 8h3',
  spark:
    'M10 3l1.6 4.9 4.9 1.6-4.9 1.6L10 16l-1.6-4.9-4.9-1.6 4.9-1.6zM18 14l.8 2.2 2.2.8-2.2.8L18 20l-.8-2.2-2.2-.8 2.2-.8z',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M20 20l-4-4',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  text: 'M6 7h12 M6 12h12 M6 17h8',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  chat: 'M4 5h16v11H9l-5 4Z M8 9h8 M8 12h5',
  next: 'M9 6l6 6-6 6',
  prev: 'M15 6l-6 6 6 6',
  help: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14 M12 17v.5',
  lock: 'M6 11h12v10H6Z M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
  briefcase: 'M4 8h16v11H4Z M9 8V5h6v3 M4 13h16',
  tasks:
    'M10 6h10M10 12h10M10 18h10M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5 2.5-2.5M3.5 18l1.5 1.5 2.5-2.5',
  funnel: 'M3.5 5h17l-6.5 7.5V19l-4 2v-8.5Z',
  cash: 'M3 6.5h18v11H3Z M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5 M6.5 10v4 M17.5 10v4',
  target:
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9 M12 11.5a.5.5 0 1 0 0 1a.5.5 0 1 0 0-1',
  play: 'M8 5.5v13l10.5-6.5Z',
  pause: 'M8.5 5.5v13 M15.5 5.5v13'
} as const

export type IconName = keyof typeof ICON_PATHS

export function Icon({
  name,
  size = 20,
  strokeWidth = 2
}: {
  name: IconName
  size?: number
  strokeWidth?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}
