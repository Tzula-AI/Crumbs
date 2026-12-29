import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { buildCorpus, halves, type Half } from './corpus'
import { answersIn } from './library'
import { unpack } from './packed'
import { scoreOf, type Score } from './score'
import { unpackSounds, withHeard, withSounds, type EvalSound } from './sounds'
import { tune, tuneSounds } from './tune'
import { tuning } from '../../src/main/engine/retrieval/tuning'

const read = (name: string) => readFileSync(join(import.meta.dirname, 'data', name))
const corpus = buildCorpus(JSON.parse(read('museum.json').toString()))
const outputs = unpack(JSON.parse(read('outputs.json').toString()), { whole: new Int8Array(Buffer.concat([read('outputs.bin'), read('outputs-tuning.bin')])), parts: read('parts.bin'), text: new Int8Array(read('text.bin')) })
const baseline = JSON.parse(read('baseline.json').toString()) as Record<Half, Score>
const mostLost = 2
const mostPushedOut = 1
const sounds = JSON.parse(read('sounds.json').toString()) as EvalSound[]
const withSound = withSounds(corpus, sounds)
const heard = withHeard(outputs, unpackSounds(JSON.parse(read('heard.json').toString()), new Int8Array(read('heard.bin'))))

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
}, 300_000)

test('the weights and cut-offs are what the tuner makes of the dev half', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crumbs-tuning-'))
  try {
    const tuned = await tune(dir, corpus, outputs, baseline.dev)
    expect(tuning, 'run npm run eval:tune').toEqual(await tuneSounds(join(dir, 'sounds'), withSound, heard, tuned))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 600_000)

test.each(halves)('%s sounds are found by character and words, and do not push out other answers', async (half) => {
  const dir = mkdtempSync(join(tmpdir(), 'crumbs-sounds-'))
  try {
    const before = scoreOf(await answersIn(join(dir, 'before'), withSound, { ...heard, sounds: undefined, soundSearches: undefined }, half))
    const now = scoreOf(await answersIn(join(dir, 'now'), withSound, heard, half))
    for (const kind of Object.keys(baseline[half].kinds) as (keyof typeof now.kinds)[]) {
      expect(now.kinds[kind]!.recall, `${kind} Recall@10`).toBeGreaterThanOrEqual(before.kinds[kind]!.recall - mostPushedOut)
    }
    expect(before.kinds['sounds like']!.recall).toBe(0)
    expect(now.kinds['sounds like']!.recall).toBeGreaterThan(58)
    expect(now.kinds.spoken!.recall).toBeGreaterThan(40)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 300_000)

test('music, noise and nature got no invented words from the real speech model', () => {
  const speaks = /speech|voice|spoken|sing|whisper|chatter|crowd|conversation/i
  const quiet = sounds.filter(({ labels }) => !labels.some((label) => speaks.test(label)))
  expect(quiet.length).toBeGreaterThan(400)
  expect(quiet.filter(({ id }) => heard.sounds![id].parts.some(({ speech }) => speech)).map(({ id }) => id)).toEqual([])
})
