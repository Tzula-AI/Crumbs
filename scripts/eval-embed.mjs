#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { testBrowser } from '../test/extension/browser.mjs'
import { checkModels, openReaders } from './eval-reader.mjs'
import { cache, data, loadTools, root } from './eval-tools.mjs'

const models = process.env.CRUMBS_EVAL_MODELS ?? join(cache, 'models')
const outputs = join(cache, 'outputs')
const sampleEdge = 96
const mostReaders = 6
const readerCount = Math.max(1, Math.min(mostReaders, Math.floor(availableParallelism() / 5)))

const hashOf = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest('hex')

async function remembered(name, work) {
  const file = join(outputs, `${name}.json`)
  const known = await readFile(file, 'utf8').catch(() => '')
  if (known) return JSON.parse(known)
  const result = await work()
  await writeFile(`${file}.part`, JSON.stringify(result))
  await rename(`${file}.part`, file)
  return result
}

async function shareOut(entries, workers, work) {
  const waiting = [...entries]
  const started = performance.now()
  let finished = 0
  await Promise.all(workers.map(async (worker) => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      await work(next, worker)
      if (++finished % 100 === 0) console.log(`${finished} of ${entries.length}, ${Math.round((performance.now() - started) / 1000)} s`)
    }
  }))
}

async function bytesOf({ id, picture }, page) {
  if ('museumId' in picture) return readFile(join(cache, 'museum', `${picture.museumId}.jpg`))
  const file = join(cache, 'screens', `${id}-${hashOf(picture.html).slice(0, 16)}.png`)
  const known = await readFile(file).catch(() => null)
  if (known) return known
  await page.setViewportSize({ width: picture.width, height: picture.height })
  await page.setContent(picture.html)
  const bytes = await page.screenshot()
  await writeFile(file, bytes)
  return bytes
}

function look(page, bytes) {
  return page.evaluate(async ([base64, edge]) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/any;base64,${base64}`)).blob())
    const scale = Math.min(1, edge / Math.max(picture.width, picture.height))
    const width = Math.max(1, Math.round(picture.width * scale))
    const height = Math.max(1, Math.round(picture.height * scale))
    const pen = new OffscreenCanvas(width, height).getContext('2d')
    pen.imageSmoothingQuality = 'high'
    pen.drawImage(picture, 0, 0, width, height)
    return { width: picture.width, height: picture.height, sample: Array.from(pen.getImageData(0, 0, width, height).data) }
  }, [bytes.toString('base64'), sampleEdge])
}

for (const folder of [outputs, join(cache, 'screens')]) await mkdir(folder, { recursive: true })
execFileSync(join(root, 'scripts/eval-museum.py'), { stdio: 'inherit' })
const { modelFiles, modelVersions, buildCorpus, dominantColors, pack } = await loadTools()
await checkModels(models, modelFiles)
const corpus = buildCorpus(JSON.parse(await readFile(join(data, 'museum.json'), 'utf8')))
const files = JSON.stringify(modelFiles.map(({ name, sha256 }) => [name, sha256]))
const keyOf = (stage) => `${stage}-${hashOf(modelVersions[stage], files).slice(0, 12)}`

const browser = await chromium.launch({ executablePath: testBrowser })
const { readers, close } = await openReaders(models, readerCount)
const workers = await Promise.all(readers.map(async (reader) => ({ reader, page: await browser.newPage() })))
const pictures = {}
const words = {}
const pictureMs = []
await shareOut(corpus.pieces.filter((piece) => 'picture' in piece), workers, async (piece, { reader, page }) => {
  const bytes = await bytesOf(piece, page)
  const key = hashOf(bytes)
  const timed = async (work) => {
    const started = performance.now()
    const result = await work()
    pictureMs.push(performance.now() - started)
    return result
  }
  pictures[piece.id] = {
    ...(await remembered(`facts-${key}`, async () => {
      const { width, height, sample } = await look(page, bytes)
      return { width, height, palette: dominantColors(Uint8Array.from(sample)) }
    })),
    vector: await remembered(`${keyOf('look')}-${key}`, () => timed(() => reader.lookAt(bytes))),
    text: await remembered(`${keyOf('words')}-${key}`, () => timed(() => reader.readWords(bytes))),
    parts: await remembered(`${keyOf('parts')}-${key}`, () => timed(() => reader.lookAtParts(bytes)))
  }
})
const texts = [...new Set(corpus.queries.flatMap(({ text }) => text ?? []))]
await shareOut(texts, workers, async (text, { reader }) => {
  words[text] = await remembered(`${keyOf('look')}-text-${hashOf(text)}`, () => reader.embedText(text))
})
await close()
await browser.close()
const inOrder = (known, ids) => Object.fromEntries(ids.map((id) => [id, known[id]]))
const exact = { space: keyOf('look'), pictures: inOrder(pictures, corpus.pieces.filter((piece) => 'picture' in piece).map(({ id }) => id)), words: inOrder(words, texts) }
const { facts, whole, parts } = pack(exact)
await writeFile(join(cache, 'exact.json'), JSON.stringify(exact))
await writeFile(join(data, 'outputs.json'), `${JSON.stringify(facts)}\n`)
await writeFile(join(data, 'outputs.bin'), whole)
await writeFile(join(data, 'parts.bin'), parts)
const middle = pictureMs.sort((one, other) => one - other)[Math.floor(pictureMs.length / 2)]
console.log(`${Object.keys(pictures).length} pictures and ${texts.length} texts; ${pictureMs.length} readings now${middle ? `, ${Math.round(middle)} ms each with ${readerCount} at once` : ''}`)
