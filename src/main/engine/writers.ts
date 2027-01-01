export type Writer = 'person' | 'ai'
export type WrittenBy = Writer | 'mixed' | 'unknown'

const everyday = new Set(
  ('a an and are as at be board by com for from has have http https image in into is it its my new no not note of on or our page picture photo screenshot '
    + 'shows some style that the their them there these they this those to two was we were what when which with without you your www').split(' ')
)
const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const startOfWord = 4

function wordsOf(text: string, isLeftOut: (word: string) => boolean = () => false): Set<string> {
  const plain = text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
  const found = new Set<string>()
  for (const { segment, isWordLike } of words.segment(plain)) {
    if (isWordLike && !isLeftOut(segment)) found.add([...segment].slice(0, startOfWord).join(''))
  }
  return found
}

export const tellingWords = (text: string): Set<string> => wordsOf(text, (word) => everyday.has(word))

export function writtenBy(before: string, by: WrittenBy, after: string, writer: Writer): WrittenBy {
  if (by === writer) return by
  if (!before.trim()) return writer
  if (writer === 'ai') return 'mixed'
  const [old, now] = [wordsOf(before), wordsOf(after)]
  const kept = [...now].filter((word) => old.has(word)).length
  return kept * 2 > Math.min(old.size, now.size) ? (by === 'unknown' ? by : 'mixed') : 'person'
}
