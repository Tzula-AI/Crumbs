#!/usr/bin/env node
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { openReaders } from './eval-reader.mjs'
import { cache, data, inLibrary, loadCorpus, loadTools, root } from './eval-tools.mjs'

const outputs = join(cache, 'outputs')
const readerCount = 2
const hashOf = (text) => createHash('sha256').update(text).digest('hex')
const tools = await loadTools()
const { modelFiles, modelVersions, downloadAll, packSounds, passageKey, passagesAskedFor, windowsOf, withSounds, mostSoundParts, soundPartSeconds } = tools
await mkdir(outputs, { recursive: true })
execFileSync(join(root, 'scripts/eval-sounds.py'), { stdio: 'inherit' })
await downloadAll({ dir: join(cache, 'models'), files: modelFiles, fetcher: fetch, stopped: new AbortController().signal, received: () => undefined })
const version = hashOf(modelVersions.sound + (await readFile(join(root, 'src/main/local/page/sound-words.json'), 'utf8'))).slice(0, 12)
const list = JSON.parse(await readFile(join(data, 'sounds.json'), 'utf8'))
const { corpus: known, outputs: seen } = await loadCorpus(tools)
const corpus = withSounds(known, list)
const { readers, close } = await openReaders(join(cache, 'models'), readerCount)

async function remembered(name, work) {
  const file = join(outputs, `${name}.json`)
  const before = await readFile(file, 'utf8').catch(() => '')
  if (before) return JSON.parse(before)
  const result = await work()
  await writeFile(`${file}.part`, JSON.stringify(result))
  await rename(`${file}.part`, file)
  return result
}

async function each(entries, work) {
  const waiting = [...entries]
  const found = {}
  await Promise.all(readers.map(async (reader) => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) found[typeof next === 'string' ? next : next.id] = await work(reader, next)
  }))
  return Object.fromEntries(entries.map((entry) => typeof entry === 'string' ? entry : entry.id).map((key) => [key, found[key]]))
}

const times = []
const sounds = await each(list, (reader, { file, sha256 }) => remembered(`heard-${version}-${sha256}`, async () => {
  const path = join(cache, 'sounds', file)
  const durationMs = await reader.durationOf(path)
  const parts = []
  for (const { from, seconds, total } of windowsOf(durationMs, Math.min(mostSoundParts, Math.ceil(durationMs / soundPartSeconds / 1000)))) {
    const started = performance.now()
    parts.push(await reader.hear(path, from, seconds, total).catch((error) => {
      throw new Error(`${file} at ${from} of ${total}`, { cause: error })
    }))
    times.push([performance.now() - started, Math.min(seconds, total - from)])
  }
  return { durationMs, parts }
}))
const texts = [...new Set(corpus.queries.flatMap(({ text }) => text ?? []))]
const soundSearches = await each(texts, (reader, text) => remembered(`sound-search-${version}-${hashOf(text)}`, () => reader.embedSound(text)))
const newTexts = texts.filter((text) => !seen.words[text])
const words = await each(newTexts, (reader, text) => remembered(`sound-look-${hashOf(text)}`, () => reader.embedText(text)))
const searches = await each(newTexts, (reader, text) => remembered(`sound-topic-${hashOf(text)}`, () => reader.embedSearch(text)))
const both = { ...seen, sounds, soundSearches, words: { ...seen.words, ...words }, searches: { ...seen.searches, ...searches } }
const asked = (await inLibrary((dir) => passagesAskedFor(dir, corpus, both))).filter((passage) => !seen.passages[passageKey(passage)]).sort()
const byPassage = await each(asked, async (reader, passage) => remembered(`sound-passage-${hashOf(passage)}`, async () => (await reader.embedPassages([passage]))[0]))
await close()
const passages = Object.fromEntries(asked.map((passage) => [passageKey(passage), byPassage[passage]]))
const { facts, vectors } = packSounds({ sounds, soundSearches, words, searches, passages })
await writeFile(join(data, 'heard.json'), `${JSON.stringify(facts)}\n`)
await writeFile(join(data, 'heard.bin'), vectors)
const [ms, seconds] = times.reduce(([one, two], [a, b]) => [one + a, two + b], [0, 0])
console.log(`${list.length} sounds, ${texts.length} searches, ${asked.length} passages${seconds ? `, ${Math.round((ms / seconds) * 60)} ms for each minute of sound with ${readerCount} at once` : ''}`)
