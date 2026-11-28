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
