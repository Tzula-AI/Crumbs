import { setImmediate, setTimeout as pause } from 'node:timers/promises'
import type { Area, HexColor, Query, QueryResult } from '@shared/types'
import type { DecodedImage, Engine, LocalReader } from '../../src/main/engine/contract'
import { openEngine } from '../../src/main/engine/engine'
import type { Tuning } from '../../src/main/engine/retrieval/tuning'
import type { Corpus, EvalQuery, Half, Piece } from './corpus'

export interface PictureOutput {
  width: number
  height: number
  palette: HexColor[]
  vector: readonly number[]
  text: string
  parts: { area: Area; vector: readonly number[] }[]
}

export interface Outputs {
  space: string
  pictures: Record<string, PictureOutput>
  words: Record<string, readonly number[]>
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

function pictureOf(bytes: Uint8Array, { pictures }: Outputs): PictureOutput {
  const id = new TextDecoder().decode(bytes.subarray(pngSignature.length))
  const known = pictures[id.split(copyMark)[0]]
  if (!known) throw new Error(`There is no output for ${id}. Run npm run eval:embed.`)
  return known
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

function replayReader(outputs: Outputs): LocalReader {
  return {
    versions: { look: outputs.space, words: outputs.space, parts: outputs.space },
    downloadBytes: 0,
    isInstalled: async () => true,
    install: async () => undefined,
    uninstall: async () => undefined,
    lookAt: async (bytes) => Float32Array.from(pictureOf(bytes, outputs).vector),
    lookAtParts: async (bytes) => pictureOf(bytes, outputs).parts.map(({ area, vector }) => ({ area, vector: Float32Array.from(vector) })),
    readWords: async (bytes) => pictureOf(bytes, outputs).text,
    async embedText(words) {
      const vector = outputs.words[words]
      if (!vector) throw new Error(`There is no output for "${words}". Run npm run eval:embed.`)
      return Float32Array.from(vector)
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

async function savePiece(engine: Engine, piece: Piece, copy = 0): Promise<string> {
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
    const { picturesLeft } = await engine.localSearchStatus()
    const texts = await Promise.all(files.map((id) => engine.get(id)))
    if (!picturesLeft && texts.every((item) => item?.readableText)) return
    await pause(20)
  }
}

function openLibrary(dir: string, outputs: Outputs, tuning?: Partial<Tuning>): Promise<Engine> {
  return openEngine(
    {
      dir,
      decodeImage: decodeWith(outputs),
      secrets: { encrypt: (plain) => new TextEncoder().encode(plain), decrypt: (sealed) => new TextDecoder().decode(sealed) },
      onLibraryChange: () => undefined,
      onChatMessage: () => undefined,
      openInBrowser: () => undefined,
      localReader: replayReader(outputs),
      fetch: async () => {
        throw new TypeError('offline')
      }
    },
    { localRestShare: 0, tuning }
  )
}

export async function answersIn(dir: string, corpus: Corpus, outputs: Outputs, half: Half, tuning?: Partial<Tuning>): Promise<Answer[]> {
  const engine = await openLibrary(dir, outputs, tuning)
  try {
    const itemIds = new Map<string, string>()
    const files: string[] = []
    for (const piece of corpus.pieces.filter((piece) => piece.half === half)) {
      const id = await savePiece(engine, piece)
      itemIds.set(piece.id, id)
      if (piece.kind === 'writing' && piece.writing.kind === 'document') files.push(id)
    }
    const pieceIds = new Map([...itemIds].map(([piece, item]) => [item, piece]))
    await engine.turnOnLocalSearch()
    await untilRead(engine, files)

    const answers: Answer[] = []
    for (const query of corpus.queries.filter((query) => query.half === half)) {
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

export async function timesAt(count: number, dir: string, corpus: Corpus, outputs: Outputs): Promise<{ words: number[]; full: number[] }> {
  const engine = await openLibrary(dir, outputs)
  try {
    for (let at = 0; at < count; at++) await savePiece(engine, corpus.pieces[at % corpus.pieces.length], Math.floor(at / corpus.pieces.length))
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
