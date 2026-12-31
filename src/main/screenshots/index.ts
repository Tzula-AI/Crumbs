import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, parse } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SaveInput } from '@shared/types'
import type { DecodedImage, Engine } from '../engine/contract'
import { sniffPicture } from '../engine/media'
import type { readFromFolder } from '../folders'
import { run } from '../updates/install'
import { markReader, ScreenshotFinder, windowTitleIn, type Screenshot } from './files'
import { screenshotFolder, type Places } from './folder'
import { ScreenshotPickup } from './pickup'

interface Options {
  stateFile: string
  places: Places
  onlyFolder?: string
  engine: Engine
  decodeImage(bytes: Uint8Array): Promise<DecodedImage>
  toPng(bytes: Uint8Array): Promise<Uint8Array>
  readMedia(bytes: Uint8Array, mime: string, name: string): Promise<SaveInput>
  untilDone<T>(work: Promise<T>): Promise<T>
  trash(path: string): Promise<void>
}

const sameMomentMs = 10_000
const newestCompared = 8
const visibleDifference = 24
const mostDifferent = 0.01

export function createPickup(options: Options): ScreenshotPickup {
  const { engine, places } = options
  const added = new Set<string>()
  return new ScreenshotPickup({
    stateFile: options.stateFile,
    finder: new ScreenshotFinder(markReader(places.platform, run)),
    engine: {
      findSame: engine.findSame,
      binnedSizes: engine.binnedSizes,
      moveToTop: engine.moveToTop,
      putOnDisk: engine.putOnDisk,
      async save(input) {
        const item = await options.untilDone(engine.save(input))
        added.add(item.id)
        return item
      }
    },
    folder: async () => options.onlyFolder ?? screenshotFolder(places, run),
    toInput: (read, file) => toInput(read, file, options),
    isAlreadyCaptured: async (input, takenAt) => {
      if (input.kind !== 'image') return false
      const { items } = await engine.query({ types: ['image', 'component'], limit: newestCompared })
      const near = items.filter(({ id, createdAt }) => !added.has(id) && Math.abs(createdAt - takenAt) <= sameMomentMs)
      if (!near.length) return false
      const taken = await options.decodeImage(input.bytes)
      for (const { id, width, height } of near) {
        if (width !== taken.width || height !== taken.height) continue
        const saved = await options.decodeImage(await readFile(engine.originalPicture(id, 0)!.path))
        if (looksSame(saved.sampleRgba, taken.sampleRgba)) return true
      }
      return false
    },
    trash: options.trash
  })
}

async function toInput({ bytes, name, mime }: Awaited<ReturnType<typeof readFromFolder>>, { path, kind }: Screenshot, { places, toPng, readMedia }: Options): Promise<SaveInput> {
  const pageTitle = parse(name).name
  if (kind === 'recording') {
    const read = await readMedia(bytes, mime, name)
    return read.kind === 'video' ? read : { kind: 'video', bytes, mime, pageTitle, poster: new Uint8Array(), durationMs: 0, width: 0, height: 0 }
  }
  if (sniffPicture(bytes)) return { kind: 'image', bytes, pageTitle: windowTitleIn(bytes) || pageTitle }
  if (extname(name).toLowerCase() === '.pdf') return { kind: 'file', bytes, name, mime }
  return { kind: 'image', bytes: places.platform === 'darwin' ? await convertOnMac(path) : await toPng(bytes), pageTitle }
}

async function convertOnMac(path: string): Promise<Uint8Array> {
  const png = join(tmpdir(), `crumbs-${randomUUID()}.png`)
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'png', path, '--out', png])
    return await readFile(png)
  } finally {
    await rm(png, { force: true })
  }
}

export function looksSame(one: Uint8Array, other: Uint8Array): boolean {
  if (one.length !== other.length) return false
  let different = 0
  for (let at = 0; at < one.length; at += 4) {
    if ([0, 1, 2].some((channel) => Math.abs(one[at + channel] - other[at + channel]) > visibleDifference)) different++
  }
  return different <= (one.length / 4) * mostDifferent
}
