import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setImmediate, setTimeout as pause } from 'node:timers/promises'
import type { Area, HexColor, Query, QueryResult } from '@shared/types'
import type { DecodedImage, Engine, LocalReader } from '../../src/main/engine/contract'
import { openEngine, type EngineInternals } from '../../src/main/engine/engine'
import type { Sources } from '../../src/main/engine/retrieval/rank'
import type { Tuning } from '../../src/main/engine/retrieval/tuning'
import type { Corpus, EvalQuery, Half, Piece } from './corpus'
import { windowsOf } from './sounds'

export interface PictureOutput {
  width: number
  height: number
  palette: HexColor[]
  vector: readonly number[]
  text: string
  parts: { area: Area; vector: readonly number[] }[]
}

export interface SoundOutput {
  durationMs: number
  parts: { word: string; speech: string; moments: { second: number; vector: readonly number[] }[] }[]
}

export interface Outputs {
  space: string
  pictures: Record<string, PictureOutput>
  words: Record<string, readonly number[]>
  searches: Record<string, readonly number[]>
  passages: Record<string, readonly number[]>
  sounds?: Record<string, SoundOutput>
  soundSearches?: Record<string, readonly number[] | null>
}

export interface Answer {
  query: EvalQuery
  found: string[]
  ms: number
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const pixelsOfMainColor = 400
const shownResults = 10
const copyMark = '~'
const soundMark = 'OggS'

function pictureOf(bytes: Uint8Array, { pictures }: Outputs): PictureOutput {
  const id = new TextDecoder().decode(bytes.subarray(pngSignature.length))
  const known = pictures[id.split(copyMark)[0]]
  if (!known) throw new Error(`There is no output for ${id}. Run npm run eval:embed.`)
  return known
}

export function passageKey(passage: string): string {
  return createHash('sha256').update(passage).digest('hex').slice(0, 16)
}

function known(vectors: Record<string, readonly number[]>, key: string, text: string): Float32Array {
  if (!vectors[key]) throw new Error(`There is no output for "${text}". Run npm run eval:embed.`)
  return Float32Array.from(vectors[key])
}

function decodeWith(outputs: Outputs) {
  return async (bytes: Uint8Array): Promise<DecodedImage> => {
    const { width, height, palette } = pictureOf(bytes, outputs)
    const sample = palette.flatMap((hex, rank) => {
      const pixel = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).concat(255)
      return Array.from({ length: Math.round(pixelsOfMainColor / 2 ** rank) }, () => pixel).flat()
    })
    return { width, height, thumb: Uint8Array.of(0xff, 0xd8, 0xff), sampleRgba: Uint8Array.from(sample) }
  }
}

function replayReader(outputs: Outputs, asked?: Set<string>): LocalReader {
  return {
    versions: { look: outputs.space, words: outputs.space, parts: outputs.space, text: `${outputs.space}/text`, sound: `${outputs.space}/sound` },
    downloadBytes: 0,
    installed: async () => (outputs.sounds ? 'all' : 'text'),
    install(_received, stopped) {
      const { promise, reject } = Promise.withResolvers<void>()
      stopped.addEventListener('abort', () => reject(stopped.reason), { once: true })
      return promise
    },
    uninstall: async () => undefined,
    lookAt: async (bytes) => Float32Array.from(pictureOf(bytes, outputs).vector),
    lookAtParts: async (bytes) => pictureOf(bytes, outputs).parts.map(({ area, vector }) => ({ area, vector: Float32Array.from(vector) })),
    readWords: async (bytes) => pictureOf(bytes, outputs).text,
    async embedText(words) {
      return known(outputs.words, words, words)
    },
    embedSearch: async (words) => known(outputs.searches, words, words),
    embedPassages: async (passages) => passages.map((passage) => asked?.add(passage) ? new Float32Array(1) : known(outputs.passages, passageKey(passage), passage)),
    durationOf: async () => 0,
    async hear(path, window) {
      const { durationMs, parts } = outputs.sounds![(await readFile(path, 'utf8')).slice(soundMark.length)]
      const heard = parts[windowsOf(durationMs, parts.length).findIndex(({ from }) => from === window.from)]
      return { ...heard, moments: heard.moments.map(({ second, vector }) => ({ second, vector: Float32Array.from(vector) })) }
    },
    async embedSound(words) {
      const vector = outputs.soundSearches?.[words]
      return vector ? Float32Array.from(vector) : null
    },
    close: () => undefined
  }
}

async function fullAnswer(engine: Engine, query: Query): Promise<{ answer: QueryResult; wordsMs: number; ms: number }> {
  const started = performance.now()
  let answer = await engine.query(query)
  const wordsMs = performance.now() - started
  while (answer.isPending) {
    await setImmediate()
    answer = await engine.query(query)
  }
  return { answer, wordsMs, ms: performance.now() - started }
}

async function savePiece(engine: Engine, piece: Piece, outputs: Outputs, copy = 0): Promise<string> {
  if (piece.kind === 'sound') {
    const bytes = new TextEncoder().encode(soundMark + piece.id)
    return (await engine.save({ kind: 'sound', bytes, mime: 'audio/ogg', durationMs: outputs.sounds?.[piece.id].durationMs ?? 1, waveform: [] })).id
  }
  if (piece.kind === 'writing') {
    const { kind, text } = piece.writing
    const title = text.split('\n')[0]
    const saved = kind === 'note'
      ? engine.save({ kind: 'text', text })
      : engine.save({ kind: 'file', bytes: new TextEncoder().encode(text), name: `${title}.txt`, mime: 'text/plain' })
    return (await saved).id
  }
  const bytes = Uint8Array.from([...pngSignature, ...new TextEncoder().encode(`${piece.id}${copyMark}${copy}`)])
  const saved = piece.kind === 'component'
    ? engine.save({ kind: 'component', bytes, component: piece.component })
    : engine.save({ kind: 'image', bytes, pageTitle: piece.pageTitle })
  return (await saved).id
}

async function untilRead(engine: Engine, files: readonly string[]): Promise<void> {
  for (;;) {
    const { itemsLeft } = await engine.localSearchStatus()
    const texts = await Promise.all(files.map((id) => engine.get(id)))
    if (!itemsLeft && texts.every((item) => item?.readableText)) return
    await pause(files.length ? 20 : 500)
  }
}

function openLibrary(dir: string, outputs: Outputs, internals: EngineInternals = {}, asked?: Set<string>): Promise<Engine> {
  return openEngine(
    {
      dir,
      decodeImage: decodeWith(outputs),
      isBlackIn: async () => true,
      secrets: { encrypt: (plain) => new TextEncoder().encode(plain), decrypt: (sealed) => new TextDecoder().decode(sealed) },
      onLibraryChange: () => undefined,
      onChatMessage: () => undefined,
      openInBrowser: () => undefined,
      localReader: replayReader(outputs, asked),
      fetch: async () => {
        throw new TypeError('offline')
      }
    },
    { localRestShare: 0, ...internals }
  )
}

export interface Seen {
  query: EvalQuery
  seqOf: Map<string, number>
  sources: Sources
}

export async function sourcesIn(dir: string, corpus: Corpus, outputs: Outputs, half: Half): Promise<Seen[]> {
  let latest: Sources | undefined
  const engine = await openLibrary(dir, outputs, { whenRanked: (_wanted, sources) => (latest = sources) })
  try {
    const seqOf = new Map<string, number>()
    const files: string[] = []
    for (const piece of corpus.pieces.filter((piece) => piece.half === half)) {
      const id = await savePiece(engine, piece, outputs)
      seqOf.set(piece.id, seqOf.size + 1)
      if (piece.kind === 'writing' && piece.writing.kind === 'document') files.push(id)
    }
    await engine.turnOnLocalSearch()
    await untilRead(engine, files)
    const seen: Seen[] = []
    for (const query of corpus.queries.filter((query) => query.half === half && query.text)) {
      await fullAnswer(engine, { text: query.text })
      seen.push({ query, seqOf, sources: latest! })
    }
    return seen
  } finally {
    await engine.close()
  }
}

export async function answersIn(dir: string, corpus: Corpus, outputs: Outputs, half: Half, tuning?: Tuning): Promise<Answer[]> {
  const engine = await openLibrary(dir, outputs, { tuning })
  try {
    const itemIds = new Map<string, string>()
    const files: string[] = []
    for (const piece of corpus.pieces.filter((piece) => piece.half === half)) {
      const id = await savePiece(engine, piece, outputs)
      itemIds.set(piece.id, id)
      if (piece.kind === 'writing' && piece.writing.kind === 'document') files.push(id)
    }
    const pieceIds = new Map([...itemIds].map(([piece, item]) => [item, piece]))
    await engine.turnOnLocalSearch()
    await untilRead(engine, files)

    const answers: Answer[] = []
    for (const query of corpus.queries.filter((query) => query.half === half && !query.onlyForTuning)) {
      const started = performance.now()
      const items = query.similarTo
        ? await engine.similar(itemIds.get(query.similarTo)!, shownResults)
        : (await fullAnswer(engine, { text: query.text, nearColor: query.nearColor, limit: shownResults })).answer.items
      answers.push({ query, found: items.map(({ id }) => pieceIds.get(id)!), ms: performance.now() - started })
    }
    return answers
  } finally {
    await engine.close()
  }
}

export async function passagesAskedFor(dir: string, corpus: Corpus, outputs: Outputs): Promise<string[]> {
  const asked = new Set<string>()
  const engine = await openLibrary(dir, outputs, {}, asked)
  try {
    const files: string[] = []
    for (const piece of corpus.pieces) {
      const id = await savePiece(engine, piece, outputs)
      if (piece.kind === 'writing' && piece.writing.kind === 'document') files.push(id)
    }
    await engine.turnOnLocalSearch()
    await untilRead(engine, files)
    return [...asked]
  } finally {
    await engine.close()
  }
}

export async function timesAt(count: number, dir: string, corpus: Corpus, outputs: Outputs): Promise<{ words: number[]; full: number[] }> {
  const engine = await openLibrary(dir, outputs)
  try {
    for (let at = 0; at < count; at++) await savePiece(engine, corpus.pieces[at % corpus.pieces.length], outputs, Math.floor(at / corpus.pieces.length))
    await engine.turnOnLocalSearch()
    await untilRead(engine, [])
    const texts = [...new Set(corpus.queries.flatMap(({ text }) => text ?? []))]
    const times: { words: number[]; full: number[] } = { words: [], full: [] }
    for (const text of texts) {
      const { wordsMs, ms } = await fullAnswer(engine, { text, limit: 400 })
      times.words.push(wordsMs)
      times.full.push(ms)
    }
    return times
  } finally {
    await engine.close()
  }
}
