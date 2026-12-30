import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../src/main/engine/contract'
import { looksSame } from '../../src/main/screenshots'
import { isWhole, markReader, ScreenshotFinder, windowTitleIn } from '../../src/main/screenshots/files'
import { screenshotFolder } from '../../src/main/screenshots/folder'
import { ScreenshotPickup } from '../../src/main/screenshots/pickup'
import { eventually, testSpace, type TestSpace } from '../engine/helpers'

const end = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]
const png = (shade: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 40, 0, 30, shade, shade, shade, ...end])
const lastYear = new Date('2025-06-01T10:00:00Z')

let space: TestSpace
let engine: Engine
let place: string
let folder: string
const running: ScreenshotPickup[] = []

beforeEach(async () => {
  space = testSpace()
  engine = await space.open()
  place = mkdtempSync(join(tmpdir(), 'crumbs-screenshots-'))
  folder = join(place, 'Desktop')
  mkdirSync(folder)
})
afterEach(async () => {
  await Promise.all(running.splice(0).map((pickup) => pickup.close()))
  await space.cleanUp()
  rmSync(place, { recursive: true, force: true })
})

function put(name: string, bytes: Uint8Array, at?: Date): string {
  const path = join(folder, name)
  writeFileSync(path, bytes)
  if (at) utimesSync(path, at, at)
  return path
}

function pickupWith({ marked = [] as string[], ...changes }: Partial<ConstructorParameters<typeof ScreenshotPickup>[0]> & { marked?: string[] } = {}) {
  const trash = vi.fn(async (path: string) => rmSync(path))
  const folderAsked = vi.fn(async () => folder)
  const pickup = new ScreenshotPickup({
    stateFile: join(place, 'screenshots.json'),
    finder: new ScreenshotFinder(async (path) => marked.some((name) => path.endsWith(name))),
    engine,
    folder: folderAsked,
    toInput: async ({ bytes, name }) => ({ kind: 'image', bytes, pageTitle: name.replace(/\.\w+$/, '') }),
    isAlreadyCaptured: async () => false,
    trash,
    lookEveryMs: 40,
    settleMs: 10,
    ...changes
  })
  running.push(pickup)
  return { pickup, trash, folderAsked }
}

const on = { addsScreenshots: true, trashesScreenshots: false }
const off = { addsScreenshots: false, trashesScreenshots: false }
const saved = async () => (await engine.query({})).items
const isReady = (pickup: ScreenshotPickup) => eventually(() => pickup.status().state === 'ready')

test('only screenshots are taken, by their mark or by their name', async () => {
  const { pickup } = pickupWith({ marked: ['bug.png'] })
  pickup.apply(on)
  await isReady(pickup)
  put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  put('bug.png', png(2))
  put('Holiday.png', png(3))
  put('.Screenshot 2026-12-28 at 4.44.00 PM.png', png(4))
  await eventually(async () => (await saved()).length === 2)
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect((await saved()).map(({ title }) => title).sort()).toEqual(['Screenshot', 'bug'])
})

test('nothing is read while it is off, and turning it off stops it', async () => {
  const { pickup, folderAsked } = pickupWith()
  put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  pickup.apply(off)
  pickup.look()
  pickup.bringIn()
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(folderAsked).not.toHaveBeenCalled()
  pickup.apply(on)
  await isReady(pickup)
  pickup.apply(off)
  const asked = folderAsked.mock.calls.length
  put('Screenshot 2026-12-28 at 4.45.00 PM.png', png(2))
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect(folderAsked).toHaveBeenCalledTimes(asked)
  expect(await saved()).toEqual([])
})

test('a file that is still being written is taken once it is whole', async () => {
  const { pickup } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  const whole = png(7)
  const path = put('Screenshot 2026-12-28 at 4.43.00 PM.png', whole.subarray(0, 15))
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect(await saved()).toEqual([])
  writeFileSync(path, whole)
  await eventually(async () => (await saved()).length === 1)
})

test('several at once, a rename and a restart save each one once', async () => {
  const first = pickupWith().pickup
  first.apply(on)
  await isReady(first)
  for (const shade of [1, 2, 3]) put(`Screenshot 2026-12-28 at 4.43.0${shade} PM.png`, png(shade))
  await eventually(async () => (await saved()).length === 3)
  renameSync(join(folder, 'Screenshot 2026-12-28 at 4.43.01 PM.png'), join(folder, 'Screenshot 2026-12-28 at 9.99.99 PM.png'))
  await first.close()
  put('Screenshot 2026-12-28 at 4.50.00 PM.png', png(4))
  const second = pickupWith().pickup
  second.apply(on)
  await eventually(async () => (await saved()).length === 4)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(await saved()).toHaveLength(4)
  expect(second.status().waiting).toBe(0)
})

test('the ones already there wait for the click, keep their dates and skip what is saved', async () => {
  const known = png(1)
  await engine.save({ kind: 'image', bytes: known })
  put('Screenshot 2025-06-01 at 10.00.00.png', known, lastYear)
  put('Screenshot 2025-06-01 at 10.00.01.png', png(2), lastYear)
  const { pickup } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  expect(pickup.status()).toMatchObject({ waiting: 2, waitingBytes: known.length * 2 })
  expect(await saved()).toHaveLength(1)
  pickup.bringIn()
  await eventually(() => pickup.status().waiting === 0 && !pickup.status().isBringingIn)
  const items = await saved()
  expect(items).toHaveLength(2)
  expect(items[1].createdAt).toBe(lastYear.getTime())
  expect(pickup.status()).toMatchObject({ done: 2, total: 2, failed: 0 })
})

test('bringing in stops and goes on where it was', async () => {
  for (let shade = 0; shade < 12; shade++) put(`Screenshot 2025-06-01 at 10.00.${10 + shade}.png`, png(shade), lastYear)
  let gate = Promise.withResolvers<void>()
  let saves = 0
  const { pickup } = pickupWith({
    engine: {
      findSame: engine.findSame,
      binnedSizes: engine.binnedSizes,
      moveToTop: engine.moveToTop, putOnDisk: engine.putOnDisk,
      async save(input) {
        if (++saves === 4) await gate.promise
        return engine.save(input)
      }
    }
  })
  pickup.apply(on)
  await isReady(pickup)
  pickup.bringIn()
  await eventually(() => saves === 4)
  pickup.stopBringingIn()
  gate.resolve()
  await eventually(() => pickup.status().waiting === 8)
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(await saved()).toHaveLength(4)
  pickup.bringIn()
  await eventually(async () => (await saved()).length === 12)
  expect(saves).toBe(12)
})

test('a file goes to the Trash only when its save is on the disk', async () => {
  const steps: string[] = []
  let isDiskFull = true
  const { pickup } = pickupWith({
    engine: {
      findSame: engine.findSame,
      binnedSizes: engine.binnedSizes,
      moveToTop: engine.moveToTop,
      async save(input) {
        if (isDiskFull) throw new Error('The disk is full.')
        const item = await engine.save(input)
        steps.push('saved')
        return item
      },
      async putOnDisk() { steps.push('on disk'); return engine.putOnDisk() }
    },
    trash: async (path) => { steps.push('trashed'); rmSync(path) }
  })
  pickup.apply({ addsScreenshots: true, trashesScreenshots: true })
  await isReady(pickup)
  put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect(readdirSync(folder)).toHaveLength(1)
  expect(steps).toEqual([])
  isDiskFull = false
  put('Screenshot 2026-12-28 at 4.44.00 PM.png', png(2))
  await eventually(() => steps.length === 3)
  expect(steps).toEqual(['saved', 'on disk', 'trashed'])
  expect(readdirSync(folder)).toEqual(['Screenshot 2026-12-28 at 4.43.00 PM.png'])
})

test('files stay where they are unless the Trash is chosen', async () => {
  const { pickup, trash } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  await eventually(async () => (await saved()).length === 1)
  await pickup.close()
  expect(trash).not.toHaveBeenCalled()
})

test('a refused folder is told, and works after trying again', async () => {
  let isAllowed = false
  const finder = new ScreenshotFinder(async () => false)
  const { pickup } = pickupWith({
    lookEveryMs: 60_000,
    finder: { find: async (path) => { if (!isAllowed) throw Object.assign(new Error('refused'), { code: 'EPERM' }); return finder.find(path) } }
  })
  pickup.apply(on)
  await eventually(() => pickup.status().state === 'refused')
  isAllowed = true
  pickup.look()
  await isReady(pickup)
})

test('what Crumbs captured itself in the same moment is not added again', async () => {
  const { pickup } = pickupWith({ isAlreadyCaptured: async () => true })
  pickup.apply(on)
  await isReady(pickup)
  put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect(await saved()).toEqual([])
  const grey = new Uint8Array(400).fill(100)
  expect(looksSame(grey, grey.map((value) => value + 6))).toBe(true)
  expect(looksSame(grey, grey.map((value, at) => (at < 40 ? 220 : value)))).toBe(false)
})

test('the folder follows the setting of the Mac and falls back to the Desktop', async () => {
  const places = { platform: 'darwin', home: place, desktop: folder, pictures: join(place, 'Pictures') } as const
  mkdirSync(join(place, 'Shots'))
  expect(await screenshotFolder(places, async () => '~/Shots\n')).toBe(join(place, 'Shots'))
  expect(await screenshotFolder(places, async () => '/Volumes/Gone\n')).toBe(folder)
  expect(await screenshotFolder(places, async () => { throw new Error('does not exist') })).toBe(folder)
  expect(await screenshotFolder({ ...places, platform: 'linux' }, async () => { throw new Error('no gsettings') })).toBe(join(place, 'Pictures/Screenshots'))
})

test('the mark of the Mac counts only when it says yes', async () => {
  const read = (answer: string) => markReader('darwin', async () => answer)('/any.png')
  expect(await read('62 70 6C 69 73 74 30 30 09 08 00 00\n00 00')).toBe(true)
  expect(await read('62 70 6C 69 73 74 30 30 08 08 00 00')).toBe(false)
  expect(await markReader('darwin', async () => { throw new Error('No such xattr') })('/any.png')).toBe(false)
})

test('a recording is whole once its index is written', async () => {
  const box = (kind: string, length: number) => { const bytes = Buffer.alloc(length); bytes.writeUInt32BE(length); bytes.write(kind, 4, 'latin1'); return bytes }
  const check = async (...boxes: Buffer[]) => {
    const bytes = Buffer.concat(boxes)
    const path = put('Screen Recording 2026-12-28 at 4.43.00 PM.mov', bytes)
    return isWhole({ path, name: '', kind: 'recording', key: '', version: '', bytes: bytes.length, takenAt: 0 })
  }
  expect(await check(box('ftyp', 20), box('mdat', 400))).toBe(false)
  expect(await check(box('ftyp', 20), box('mdat', 400), box('moov', 80).subarray(0, 40))).toBe(false)
  expect(await check(box('ftyp', 20), box('mdat', 400), box('moov', 80))).toBe(true)
})

test('the name of the window is read from the picture when it is there', () => {
  const chunk = (kind: string, text: string) => { const data = Buffer.from(text, 'latin1'); const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(kind, 4, 'latin1'); return Buffer.concat([head, data, Buffer.alloc(4)]) }
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  expect(windowTitleIn(Buffer.concat([start, chunk('IHDR', 'x'.repeat(13)), chunk('tEXt', 'Title\0Chair shop'), chunk('IDAT', '')]))).toBe('Chair shop')
  expect(windowTitleIn(Buffer.concat([start, chunk('IHDR', 'x'.repeat(13)), chunk('IDAT', '')]))).toBe('')
})

test('a new screenshot that is already saved moves that save to the top, and its file goes to the Trash', async () => {
  const old = await engine.save({ kind: 'image', bytes: png(1), createdAt: lastYear.getTime() })
  await engine.save({ kind: 'image', bytes: png(2), createdAt: lastYear.getTime() + 1000 })
  const { pickup, trash } = pickupWith()
  pickup.apply({ addsScreenshots: true, trashesScreenshots: true })
  await isReady(pickup)
  const path = put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  await eventually(() => trash.mock.calls.length === 1)
  expect(trash).toHaveBeenCalledWith(path)
  expect((await saved()).map(({ id }) => id)[0]).toBe(old.id)
  expect(await saved()).toHaveLength(2)
})

test('a new screenshot of something in the bin is saved again', async () => {
  const old = await engine.save({ kind: 'image', bytes: png(1) })
  await engine.moveToBin([old.id])
  const { pickup } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  put('Screenshot 2026-12-28 at 4.43.00 PM.png', png(1))
  await eventually(async () => (await saved()).length === 1)
})

test('closing ends while the folder is watched and while old ones come in', async () => {
  for (let shade = 0; shade < 20; shade++) put(`Screenshot 2025-06-01 at 10.00.${10 + shade}.png`, png(shade), lastYear)
  const { pickup } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  await pickup.close()
  const again = pickupWith().pickup
  again.apply(on)
  await isReady(again)
  again.bringIn()
  await eventually(() => again.status().done >= 2)
  const started = performance.now()
  await again.close()
  expect(performance.now() - started).toBeLessThan(500)
  const kept = (await saved()).length
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(await saved()).toHaveLength(kept)
  expect(kept).toBeLessThan(20)
})

test('deleting a screenshot for good moves its file to the Trash, and only that file', async () => {
  const { pickup, trash } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  const paths = [1, 2, 3, 4].map((shade) => put(`Screenshot 2026-12-28 at 4.43.0${shade} PM.png`, png(shade)))
  put('Holiday.png', png(1))
  await eventually(async () => (await saved()).length === 4)
  const idOf = async (shade: number) => (await engine.findSame(png(shade)))!.id
  const [first, second, third] = [await idOf(1), await idOf(2), await idOf(3)]
  await engine.moveToBin([first, second, third])
  await pickup.deleteWithFiles([first], () => engine.deleteForever([first]))
  expect(trash.mock.calls).toEqual([[paths[0]]])
  writeFileSync(paths[1], png(9))
  await pickup.deleteWithFiles('all', () => engine.emptyBin())
  expect(trash.mock.calls).toEqual([[paths[0]], [paths[2]]])
  expect(readdirSync(folder).sort()).toEqual(['Holiday.png', 'Screenshot 2026-12-28 at 4.43.02 PM.png', 'Screenshot 2026-12-28 at 4.43.04 PM.png'])
})

test('files stay when the items could not be deleted, when a copy is still in the library, and while it is off', async () => {
  const { pickup, trash, folderAsked } = pickupWith()
  pickup.apply(on)
  await isReady(pickup)
  put('Screenshot 2026-12-28 at 4.43.01 PM.png', png(1))
  await eventually(async () => (await saved()).length === 1)
  const [{ id }] = await saved()
  await engine.moveToBin([id])
  await expect(pickup.deleteWithFiles([id], async () => { throw new Error('The disk is full.') })).rejects.toThrow('The disk is full.')
  await engine.save({ kind: 'image', bytes: png(1) })
  await pickup.deleteWithFiles('all', () => engine.emptyBin())
  await engine.moveToBin((await saved()).map((item) => item.id))
  pickup.apply(off)
  folderAsked.mockClear()
  await pickup.deleteWithFiles('all', () => engine.emptyBin())
  expect(folderAsked).not.toHaveBeenCalled()
  expect(trash).not.toHaveBeenCalled()
})
