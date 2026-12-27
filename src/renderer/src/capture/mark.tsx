export function CrumbsMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
      <rect x="7" y="7" width="23" height="30" rx="5.5" />
      <rect x="34" y="7" width="23" height="19" rx="5.5" />
      <rect x="7" y="41" width="23" height="16" rx="5.5" />
      <circle cx="45.5" cy="43.5" r="10" />
    </svg>
  )
}
