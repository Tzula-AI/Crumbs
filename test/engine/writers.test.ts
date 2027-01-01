import { expect, test } from 'vitest'
import { allByAi, isAnotherText, noneByAi, ownPart, rewritten, type Writer } from '../../src/main/engine/writers'

function written(...steps: [writer: Writer, text: string][]): string {
  let [text, ai] = ['', noneByAi]
  for (const [writer, next] of steps) [text, ai] = [next, rewritten(text, ai, next, writer)]
  return ownPart(text, ai)
}

test.each<[string, [Writer, string][], string]>([
  ['all by AI', [['ai', 'The card says zebra']], ''],
  ['all by the person', [['person', 'Ask Bo']], 'Ask Bo'],
  ['the person adds behind', [['ai', 'It says zebra'], ['person', 'It says zebra and Bo knows']], 'and Bo knows'],
  ['the person writes in the middle', [['ai', 'It says zebra'], ['person', 'It really says zebra']], 'really'],
  ['the person types against a word of AI', [['ai', 'Zebrafish'], ['person', 'Zebrafish!'], ['person', 'Zebrafishes! ok']], 'ok'],
  ['the person deletes a word letter by letter', [['ai', 'Zebrafish now'], ['person', 'Zebrafis now'], ['person', 'Zebrafi now'], ['person', 'Zebra now']], ''],
  ['the person starts over', [['ai', 'It says zebra'], ['person', ''], ['person', 'It is mine']], 'It is mine'],
  ['AI adds to the words of the person', [['person', 'Ask Bo'], ['ai', 'Ask Bo\n\nzebra inside']], 'Ask Bo'],
  ['AI keeps a phrase of the person', [['person', 'Call Bo about the lamp'], ['ai', 'zebra: call Bo about the lamp today']], 'Bo about the lamp'],
  ['AI writes something else with the same small words', [['person', 'The one from Bo'], ['ai', 'The zebra from Bo']], ''],
  ['AI writes the same again', [['person', 'Ask Bo'], ['ai', 'Ask Bo']], 'Ask Bo'],
  ['the person types a word AI had used and removed', [['ai', 'zebra'], ['ai', 'horse'], ['person', 'horse zebra']], 'zebra']
])('%s', (_name, steps, own) => expect(written(...steps)).toBe(own))

test('a very long note is still split between its writers', () => {
  const long = Array.from({ length: 4500 }, (_, at) => `w${at}`).join(' ')
  const ai = rewritten('', noneByAi, long, 'ai')
  const changed = `mine ${long.replace('w10 ', 'between ').replace('w4400 ', 'end ')} last`
  expect(ownPart(changed, rewritten(long, ai, changed, 'person'))).toMatch(/^mine\s+between\s+end\s+last$/)
})

test('everything by AI means everything, however long', () => {
  expect(ownPart('a'.repeat(5000), allByAi)).toBe('')
  expect(ownPart('mine', noneByAi)).toBe('mine')
})

test('a title is another one when half of the old words or more are gone', () => {
  expect(isAnotherText('Zebrafish invoice', 'Zebrafish invoice, paid')).toBe(false)
  expect(isAnotherText('Order page', 'Order list')).toBe(true)
  expect(isAnotherText('Order 4200 for Maya', 'Order page mine')).toBe(true)
})
