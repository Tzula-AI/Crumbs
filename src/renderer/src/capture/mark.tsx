export function CrumbsMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M31.8 14.3A22 22 0 1 0 49.9 34.1A8.5 8.5 0 0 1 38.5 27.5A8.5 8.5 0 0 1 31.8 14.3ZM16 32a3 3 0 1 0 6 0a3 3 0 1 0 -6 0ZM27 45a3 3 0 1 0 6 0a3 3 0 1 0 -6 0ZM41 16a5 5 0 1 0 10 0a5 5 0 1 0 -10 0ZM54 25a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z" />
    </svg>
  )
}
