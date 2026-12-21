/** The bus from the app logo, in the current text colour. */
export function BusIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="120 120 272 288" className={className} aria-hidden="true">
      <path d="M136 336V176a40 40 0 0 1 40-40h160a40 40 0 0 1 40 40v160a24 24 0 0 1-24 24H160a24 24 0 0 1-24-24Z" fill="currentColor" />
      <rect x="168" y="176" width="176" height="80" rx="12" fill="white" />
      <circle cx="192" cy="312" r="18" fill="white" />
      <circle cx="320" cy="312" r="18" fill="white" />
      <path d="M176 360v32M336 360v32" stroke="currentColor" strokeWidth="28" strokeLinecap="round" />
    </svg>
  )
}

export function PlaneIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"
      />
    </svg>
  )
}

export function CarIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"
      />
    </svg>
  )
}
