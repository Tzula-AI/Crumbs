import type { SoundWindow } from '../contract'
import type { ItemRow } from '../library'

export const soundPartSeconds = 30
export const mostSoundParts = 20
const mostWords = 3
const leastShare = 0.25
const spokenVoice = 'spoken voice'
const automaticTitle = /^sound( (saved )?from .*)?$/i

export function soundWindow(part: number, durationMs: number): SoundWindow {
  const total = durationMs / 1000
  const parts = Math.min(mostSoundParts, Math.ceil(total / soundPartSeconds))
  const seconds = Math.min(soundPartSeconds, total / parts)
  return { from: parts > 1 ? (part * (total - seconds)) / (parts - 1) : 0, seconds, total }
}

export function soundWords(parts: readonly { word: string; speech: string }[]): string[] {
  const counts = new Map<string, number>()
  for (const { word, speech } of parts) {
    for (const heard of new Set([word, speech && spokenVoice])) if (heard) counts.set(heard, (counts.get(heard) ?? 0) + 1)
  }
  return [...counts]
    .filter(([, count]) => count >= parts.length * leastShare)
    .sort(([, one], [, other]) => other - one)
    .slice(0, mostWords)
    .map(([word]) => word)
}

export function titleFromSound({ type, title, title_edited, source }: Pick<ItemRow, 'type' | 'title' | 'title_edited' | 'source'>, words: readonly string[]): string {
  if (type !== 'sound' || title_edited || !words.length || !automaticTitle.test(title)) return title
  const [first] = words
  return `${first[0].toUpperCase()}${first.slice(1)}${source ? ` from ${source}` : ''}`
}
