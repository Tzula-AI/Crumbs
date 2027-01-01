export type Writer = 'person' | 'ai'
export type Ranges = [from: number, to: number][]

const END = Number.MAX_SAFE_INTEGER
const mostCompared = 4_000_000
const leastWordsKept = 3
const isWord = /\S/

export const allByAi = JSON.stringify([[0, END]] satisfies Ranges)
export const noneByAi = '[]'

interface Unit {
  text: string
  isAi: boolean
}

export function rewritten(before: string, aiBefore: string, after: string, writer: Writer): string {
  const old = unitsOf(before, JSON.parse(aiBefore) as Ranges)
  const now = (after.match(/\s+|\S+/g) ?? []).map((text): Unit => ({ text, isAi: writer === 'ai' }))
  const carried = matches(old, now)
  for (const [from, at] of carried) now[at].isAi = old[from].isAi
  const gone = new Set(carried.map(([from]) => from))
  const aiWords = old.filter(({ text, isAi }, at) => isAi && isWord.test(text) && !gone.has(at))
  const known = new Set(carried.map(([, at]) => at))
  if (writer === 'ai') keepWholePhrases(now, known, ownPart(before, aiBefore))
  else now.forEach((unit, at) => { if (!known.has(at)) unit.isAi = aiWords.some(({ text }) => isNearly(text, unit.text)) })
  now.forEach((unit, at) => {
    if (!isWord.test(unit.text)) unit.isAi = (now[at - 1]?.isAi ?? true) && (now[at + 1]?.isAi ?? true)
  })
  return JSON.stringify(rangesOf(now))
}

function isNearly(one: string, other: string): boolean {
  const shortest = Math.min(one.length, other.length)
  let [start, end] = [0, 0]
  while (start < shortest && one[start] === other[start]) start++
  while (end < shortest - start && one[one.length - 1 - end] === other[other.length - 1 - end]) end++
  return (start + end) * 2 > Math.max(one.length, other.length)
}

export function isAnotherText(before: string, after: string): boolean {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const old = words(before)
  const kept = new Set(words(after))
  return old.filter((word) => kept.has(word)).length * 2 <= old.length
}

export function ownPart(text: string, ai: string): string {
  const ranges = JSON.parse(ai) as Ranges
  if (!ranges.length) return text
  let own = ''
  let at = 0
  for (const [from, to] of ranges) {
    own += text.slice(at, from)
    at = to
  }
  return (own + text.slice(at)).replace(/[ \t]{2,}/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function unitsOf(text: string, ai: Ranges): Unit[] {
  const units: Unit[] = []
  for (const { 0: part, index } of text.matchAll(/\s+|\S+/g)) {
    units.push({ text: part, isAi: ai.some(([from, to]) => from < index + part.length && to > index) })
  }
  return units
}

function matches(old: readonly Unit[], now: readonly Unit[]): [from: number, at: number][] {
  const found: [number, number][] = []
  let start = 0
  while (start < old.length && start < now.length && old[start].text === now[start].text) found.push([start, start++])
  let [oldEnd, nowEnd] = [old.length, now.length]
  while (oldEnd > start && nowEnd > start && old[oldEnd - 1].text === now[nowEnd - 1].text) found.push([--oldEnd, --nowEnd])
  const [rows, columns] = [oldEnd - start, nowEnd - start]
  if (!rows || !columns) return found
  if (rows * columns > mostCompared) return [...found, ...sameWords(old, now, start, nowEnd)]
  const lengths = new Uint16Array((rows + 1) * (columns + 1))
  const lengthAt = (row: number, column: number) => lengths[row * (columns + 1) + column]
  for (let row = rows - 1; row >= 0; row--) for (let column = columns - 1; column >= 0; column--) {
    lengths[row * (columns + 1) + column] = old[start + row].text === now[start + column].text
      ? lengthAt(row + 1, column + 1) + 1 : Math.max(lengthAt(row + 1, column), lengthAt(row, column + 1))
  }
  for (let row = 0, column = 0; row < rows && column < columns;) {
    if (old[start + row].text === now[start + column].text) found.push([start + row++, start + column++])
    else if (lengthAt(row + 1, column) >= lengthAt(row, column + 1)) row++
    else column++
  }
  return found
}

function sameWords(old: readonly Unit[], now: readonly Unit[], from: number, to: number): [number, number][] {
  const byAi = new Map(old.flatMap(({ text, isAi }, index) => (isAi ? [[text, index] as const] : [])))
  return now.slice(from, to).flatMap(({ text }, index): [number, number][] => {
    const known = byAi.get(text)
    return known === undefined ? [] : [[known, from + index]]
  })
}

function keepWholePhrases(now: Unit[], carried: ReadonlySet<number>, ownBefore: string): void {
  for (let from = 0; from < now.length; from++) {
    if (now[from].isAi || !carried.has(from)) continue
    let to = from
    while (to < now.length && !now[to].isAi) to++
    const phrase = now.slice(from, to)
    const isWhole = phrase.map(({ text }) => text).join('').trim() === ownBefore
    if (!isWhole && phrase.filter(({ text }) => isWord.test(text)).length < leastWordsKept) for (const unit of phrase) unit.isAi = true
    from = to
  }
}

function rangesOf(units: readonly Unit[]): Ranges {
  const ranges: Ranges = []
  let at = 0
  for (const { text, isAi } of units) {
    const last = ranges.at(-1)
    if (isAi && last?.[1] === at) last[1] += text.length
    else if (isAi) ranges.push([at, at + text.length])
    at += text.length
  }
  return ranges
}
