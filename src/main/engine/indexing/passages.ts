import type { ItemRow } from '../library'

type Told = Pick<ItemRow, 'type' | 'title' | 'title_edited' | 'note' | 'summary' | 'tags' | 'artist' | 'readable_text' | 'local_text'>

const wordsInPassage = 150
const wordsShared = 30
const mostPassages = 8
const titlesWithoutMeaning = new Set(['Picture', 'Video', 'Sound', 'Component', 'File'])

export function passagesOf(item: Told, fileText: string): string[] {
  if (item.type === 'colour') return []
  const saysNothing = !item.title_edited && titlesWithoutMeaning.has(item.title)
  const title = saysNothing || item.note.startsWith(item.title) ? '' : item.title
  const tags = (JSON.parse(item.tags) as string[]).join(', ')
  const text = [title, item.artist, item.note, item.summary, tags, item.readable_text, item.local_text, fileText].filter(Boolean).join('\n')
  const words = text.split(/\s+/).filter(Boolean)
  const passages: string[] = []
  for (let from = 0; from < words.length && passages.length < mostPassages; from += wordsInPassage - wordsShared) {
    passages.push(words.slice(from, from + wordsInPassage).join(' '))
    if (from + wordsInPassage >= words.length) break
  }
  return passages
}
