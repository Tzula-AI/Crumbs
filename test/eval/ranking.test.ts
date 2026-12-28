import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { buildCorpus, halves, type Half } from './corpus'
import { answersIn } from './library'
import { unpack } from './packed'
import { scoreOf, type Score } from './score'

const read = (name: string) => readFileSync(join(import.meta.dirname, 'data', name))
const corpus = buildCorpus(JSON.parse(read('museum.json').toString()))
const outputs = unpack(JSON.parse(read('outputs.json').toString()), { whole: new Int8Array(read('outputs.bin')), parts: read('parts.bin') })
const baseline = JSON.parse(read('baseline.json').toString()) as Record<Half, Score>
const mostLost = 2

test('every right answer is in the same half as its question, and the halves share nothing', () => {
  const halfOf = new Map(corpus.pieces.map(({ id, half }) => [id, half]))
  expect(halfOf.size).toBe(corpus.pieces.length)
  for (const { half, relevant, similarTo } of corpus.queries) {
    for (const id of [...relevant, ...(similarTo ? [similarTo] : [])]) expect(halfOf.get(id)).toBe(half)
  }
})

test.each(halves)('no kind of %s query is found worse than at the start', async (half) => {
  const dir = mkdtempSync(join(tmpdir(), 'crumbs-ranking-'))
  try {
    const { kinds, absent } = scoreOf(await answersIn(dir, corpus, outputs, half))
    const before = baseline[half]
    expect(Object.keys(kinds)).toEqual(Object.keys(before.kinds))
    for (const [kind, now] of Object.entries(kinds)) {
      const then = before.kinds[kind as keyof typeof kinds]!
      expect(now.ndcg, `${kind} nDCG@10`).toBeGreaterThanOrEqual(then.ndcg - mostLost)
      expect(now.recall, `${kind} Recall@10`).toBeGreaterThanOrEqual(then.recall - mostLost)
    }
    expect(absent.atMostOneWrong, 'searches that nothing fits').toBeGreaterThanOrEqual(before.absent.atMostOneWrong - mostLost)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
