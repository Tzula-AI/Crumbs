#!/usr/bin/env node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cache, data, loadTools } from './eval-tools.mjs'

const baselineFile = join(data, 'baseline.json')
const itemsForSpeed = 20_000
const { buildCorpus, answersIn, timesAt, scoreOf, tableOf, unpack } = await loadTools()
const corpus = buildCorpus(JSON.parse(await readFile(join(data, 'museum.json'), 'utf8')))
const packed = unpack(JSON.parse(await readFile(join(data, 'outputs.json'), 'utf8')), {
  whole: new Int8Array(await readFile(join(data, 'outputs.bin'))), parts: await readFile(join(data, 'parts.bin'))
})
const outputs = process.argv.includes('exact') ? JSON.parse(await readFile(join(cache, 'exact.json'), 'utf8')) : packed
const baseline = JSON.parse(await readFile(baselineFile, 'utf8').catch(() => 'null'))

const spread = (times) => {
  const sorted = times.toSorted((one, other) => one - other)
  return `middle ${sorted[sorted.length >> 1].toFixed(1)} ms, p95 ${sorted[Math.floor(sorted.length * 0.95)].toFixed(1)} ms`
}

async function inLibrary(work) {
  const dir = await mkdtemp(join(tmpdir(), 'crumbs-eval-'))
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

if (process.argv[2] === 'speed') {
  const { words, full } = await inLibrary((dir) => timesAt(itemsForSpeed, dir, corpus, outputs))
  console.log(`${itemsForSpeed} items, ${words.length} searches.\nFirst answer, words: ${spread(words)}.\nFull answer: ${spread(full)}. The text model's own time comes on top.`)
} else {
  const scores = {}
  for (const half of ['dev', 'held-out']) {
    const answers = await inLibrary((dir) => answersIn(dir, corpus, outputs, half))
    scores[half] = scoreOf(answers)
    console.log(`\n## ${half}\n\n${tableOf(scores[half], baseline?.[half])}\n\nAnswer time here: ${spread(answers.map(({ ms }) => ms))}.`)
  }
  if (process.argv[2] === 'baseline') {
    if (baseline) throw new Error('The baseline is already recorded.')
    await writeFile(baselineFile, `${JSON.stringify(scores, null, 1)}\n`)
  }
}
