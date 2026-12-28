import type { Item } from '@shared/types'

export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1000, unit = 0
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++ }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} ${units[unit]}`
}

const KINDS: [RegExp, string][] = [
  [/^application\/pdf$/, 'PDF'], [/^font\//, 'Font'], [/^video\//, 'Video'], [/^audio\//, 'Sound'], [/^image\//, 'Picture'],
  [/^application\/zip$/, 'Zip archive'], [/^text\/(plain|markdown)$/, 'Text'], [/^text\/csv$/, 'Spreadsheet'], [/^text\/html$/, 'Web page']
]

export function fileKind(item: Pick<Item, 'mime' | 'fileName'>): string {
  const known = KINDS.find(([pattern]) => pattern.test(item.mime))?.[1]
  if (known) return known
  const extension = /\.([a-z0-9]{1,10})$/i.exec(item.fileName)?.[1]
  return extension ? `${extension.toUpperCase()} file` : 'File'
}

export function playedFraction(currentSeconds: number, mediaSeconds: number, savedMs: number): number {
  const total = Number.isFinite(mediaSeconds) && mediaSeconds > 0 ? mediaSeconds : savedMs / 1000
  return total > 0 ? Math.min(1, Math.max(0, currentSeconds / total)) : 0
}

export function secondsAt(fraction: number, mediaSeconds: number, savedMs: number): number {
  const total = Number.isFinite(mediaSeconds) && mediaSeconds > 0 ? mediaSeconds : savedMs / 1000
  return Math.min(1, Math.max(0, fraction)) * total
}

export function dayText(at: number, now = Date.now()): string {
  const day = (ms: number) => { const date = new Date(ms); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() }
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return new Date(at).toLocaleDateString(undefined, new Date(at).getFullYear() === new Date(now).getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}
