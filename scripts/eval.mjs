#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cache, data, inLibrary, loadCorpus, loadSounds, loadTools } from './eval-tools.mjs'

const baselineFile = join(data, 'baseline.json')
const itemsForSpeed = 20_000
const tools = await loadTools()
const { answersIn, timesAt, scoreOf, tableOf } = tools
const { corpus, outputs: packed } = await loadCorpus(tools)
const outputs = process.argv.includes('exact') ? JSON.parse(await readFile(join(cache, 'exact.json'), 'utf8')) : packed
const baseline = JSON.parse(await readFile(baselineFile, 'utf8').catch(() => 'null'))

const spread = (times) => {
  const sorted = times.toSorted((one, other) => one - other)
  return `middle ${sorted[sorted.length >> 1].toFixed(1)} ms, p95 ${sorted[Math.floor(sorted.length * 0.95)].toFixed(1)} ms`
}

if (process.argv[2] === 'speed') {
  const { words, full } = await inLibrary((dir) => timesAt(itemsForSpeed, dir, corpus, outputs))
  console.log(`${itemsForSpeed} items, ${words.length} searches.\nFirst answer, words: ${spread(words)}.\nFull answer: ${spread(full)}. The text model's own time comes on top.`)
} else if (process.argv[2] === 'sounds') {
  const { corpus: all, outputs: heard } = await loadSounds(tools, { corpus, outputs })
  const unheard = { ...heard, sounds: undefined, soundSearches: undefined }
  for (const half of ['dev', 'held-out']) {
    const [before, after] = [await inLibrary((dir) => answersIn(dir, all, unheard, half)), await inLibrary((dir) => answersIn(dir, all, heard, half))]
    console.log(`\n## ${half}, against the same library before sounds were heard\n\n${tableOf(scoreOf(after), scoreOf(before))}`)
  }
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
