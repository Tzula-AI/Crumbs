import { screenRecordingTitle, screenshotTitle } from '@shared/screenshot-names'
import type { ItemRow } from '../library'
import { shorten } from '../text'

type Told = Pick<ItemRow, 'type' | 'title' | 'title_edited' | 'note' | 'summary' | 'tags' | 'artist' | 'readable_text' | 'local_text' | 'sound_words' | 'spoken_text'>

const wordsInPassage = 150
const wordsShared = 30
const mostPassages = 8
const leastSpokenWords = 12
const titlesWithoutMeaning = new Set(['Picture', 'Video', 'Sound', 'Component', 'File', screenshotTitle, screenRecordingTitle])

const menuBar = /\b(File|Edit|View|Window|Help)\b.*\b(Edit|View|Window|Help)\b/

export function titleFromWords(item: Pick<ItemRow, 'title' | 'title_edited'>, words: string): string {
  if (item.title_edited || item.title !== screenshotTitle) return item.title
  const lines = words.split('\n').map((line) => shorten(line, 60)).filter((line) => !menuBar.test(line))
  const wordsIn = (line: string) => line.match(/\p{L}{2,}/gu)?.length ?? 0
  return lines.find((line) => wordsIn(line) >= 3) ?? lines.find((line) => wordsIn(line) >= 2) ?? item.title
}

export function passagesOf(item: Told, fileText: string, writtenOnPictures: string): string[] {
  if (item.type === 'colour') return []
  const [firstSound] = JSON.parse(item.sound_words) as string[]
  const isNamedAfterSound = item.type === 'sound' && firstSound && item.title.toLowerCase().startsWith(firstSound)
  const saysNothing = !item.title_edited && (titlesWithoutMeaning.has(item.title) || isNamedAfterSound)
  const title = saysNothing || item.note.startsWith(item.title) ? '' : item.title
  const spoken = item.spoken_text.split(/\s+/).length >= leastSpokenWords ? item.spoken_text : ''
  const tags = (JSON.parse(item.tags) as string[]).join(', ')
  const text = [title, item.artist, item.note, writtenOnPictures, item.summary, tags, item.readable_text, item.local_text, spoken, fileText].filter(Boolean).join('\n')
  const words = text.split(/\s+/).filter(Boolean)
  const passages: string[] = []
  for (let from = 0; from < words.length && passages.length < mostPassages; from += wordsInPassage - wordsShared) {
    passages.push(words.slice(from, from + wordsInPassage).join(' '))
    if (from + wordsInPassage >= words.length) break
  }
  return passages
}
