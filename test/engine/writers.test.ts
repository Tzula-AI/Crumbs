import { expect, test } from 'vitest'
import { tellingWords, writtenBy, type Writer, type WrittenBy } from '../../src/main/engine/writers'

function written(...steps: [writer: Writer, text: string][]): WrittenBy {
  let [text, by]: [string, WrittenBy] = ['', 'person']
  for (const [writer, next] of steps) [text, by] = [next, writtenBy(text, by, next, writer)]
  return by
}

test.each<[string, [Writer, string][], WrittenBy]>([
  ['only the person', [['person', 'Ask Bo'], ['person', 'Ask Bo first']], 'person'],
  ['only AI', [['ai', 'A zebrafish'], ['ai', 'Two zebrafish']], 'ai'],
  ['AI after the person', [['person', 'Buy paint'], ['ai', 'A zebrafish']], 'mixed'],
  ['a word of AI corrected', [['ai', 'A TEAPOT'], ['person', 'Teapots']], 'mixed'],
  ['more after the words of AI', [['ai', 'A zebrafish'], ['person', 'A zebrafish, paid']], 'mixed'],
  ['all other words by the person', [['ai', 'A zebrafish'], ['person', 'A letter from Bo']], 'person'],
  ['mixed, then all other words by the person', [['person', 'Buy paint'], ['ai', 'Buy zebrafish'], ['person', 'Letter from Bo']], 'person'],
  ['one word of AI among those of the person', [['ai', 'A zebrafish on a page'], ['person', 'Ask Bo about the zebrafish']], 'person'],
  ['words of AI cut short', [['ai', 'A card that shows one zebrafish'], ['person', 'one zebrafish']], 'mixed'],
  ['emptied, then AI', [['person', 'Ask Bo'], ['person', ''], ['ai', 'A zebrafish']], 'ai']
])('who wrote a text: %s', (_, steps, by) => {
  expect(written(...steps)).toBe(by)
})

test('words of an unknown writer stay unknown when the person adds to them', () => {
  expect(writtenBy('Ask Bo', 'unknown', 'Ask Bo first', 'person')).toBe('unknown')
  expect(writtenBy('Ask Bo', 'unknown', 'Ask Bo first', 'ai')).toBe('mixed')
})

test('texts share a word when it tells something, as a whole word in any script', () => {
  const known = tellingWords('The page of Maya Brandt, card 5544 or 5, 東京の写真')
  const sharesWord = (text: string) => [...tellingWords(text)].some((word) => known.has(word))
  for (const text of ['BRANDT board', 'for_maya', '5544', '東京']) expect(sharesWord(text), text).toBe(true)
  for (const text of ['The page of my own', 'brandts', '5 lamps', 'Kitchen', 'New board', '']) expect(sharesWord(text), text).toBe(false)
})
