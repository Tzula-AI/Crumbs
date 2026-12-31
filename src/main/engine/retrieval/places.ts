import type { Item, WordPlace } from '@shared/types'

const endings = /(?:ings?|ed|es|s|e|y|ies)$/
const minStem = 3
const longestEnding = 4

export function placeFinder(words: readonly string[]): (item: Item) => WordPlace[] {
  const stems = words.map((word, at) => {
    const known = plain(word)
    const stem = known.replace(endings, '')
    const start = stem.length < minStem ? known : stem
    return at === words.length - 1 ? start : `${start}\\p{L}{0,${longestEnding}}(?![\\p{L}\\p{N}])`
  })
  const wanted = stems.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${stems.join('|')})`, 'u') : null
  return (item) => {
    if (!wanted) return []
    const fields: [WordPlace, string][] = [
      ['title', item.title],
      ['note', item.note],
      ['comment', item.comments.map(({ text }) => text).join('\n')],
      ['tags', item.tags.join('\n')],
      ['description', item.aiSummary],
      ['details', [item.artist, item.source, item.url, item.fileName, item.component?.name, ...item.soundWords].join('\n')]
    ]
    const places = fields.filter(([, text]) => text && wanted.test(plain(text))).map(([place]) => place)
    return places.length ? places : ['text']
  }
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}
