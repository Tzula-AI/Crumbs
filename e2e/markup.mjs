import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright'
import { openPrivateDesktop } from './private-desktop.mjs'

const shots = join(import.meta.dirname, 'shots', 'markup')
await mkdir(shots, { recursive: true })
const userData = await mkdtemp(join(tmpdir(), 'crumbs-markup-'))
const packaged = process.env.CRUMBS_APP
const appDir = join(import.meta.dirname, '..')
const desktop = process.platform === 'linux' ? await openPrivateDesktop() : null
const PAGE = { x: 120, y: 60 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const RED = [224, 52, 43]
const errors = []

const until = async (what, check) => {
  for (let tries = 0; tries < 200; tries++) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}

let app
let library
const launch = async () => {
  const args = process.platform === 'linux' ? ['--disable-gpu', '--password-store=basic', ...(process.env.CRUMBS_NO_SANDBOX ? ['--no-sandbox'] : [])] : []
  const options = {
    ...(packaged ? { executablePath: packaged, args } : { args: [...args, appDir] }),
    env: { ...(desktop?.env ?? process.env), CRUMBS_USER_DATA: userData, CRUMBS_SCREENSHOTS: join(userData, 'Screenshots') }, timeout: 60_000
  }
  app = await _electron.launch(options).catch(() => _electron.launch(options))
  library = await until('library window', () => app.windows().find((window) => window.url().includes('library.html')))
  library.on('pageerror', (error) => errors.push(error.message))
  library.on('console', (message) => message.type() === 'error' && !message.text().includes('Not allowed') && errors.push(message.text()))
}
const step = async (name, run) => {
  const started = performance.now()
  await run().catch(async (error) => {
    await library.screenshot({ path: join(shots, 'failed.png') }).catch(() => {})
    throw error
  })
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}
const isShown = (part) => app.evaluate(({ BrowserWindow }, wanted) => {
  const window = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes(wanted))
  return !!window && window.isVisible() && window.getOpacity() > 0
}, part)
const pixelsOf = (picture) => library.evaluate(async (from) => {
  const bitmap = await createImageBitmap(typeof from === 'string' ? await (await fetch(from)).blob() : new Blob([new Uint8Array(from)]))
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
  pen.drawImage(bitmap, 0, 0)
  return { width: bitmap.width, height: bitmap.height, rgba: [...pen.getImageData(0, 0, bitmap.width, bitmap.height).data] }
}, picture)
const colorAt = ({ width, rgba }, x, y) => rgba.slice((Math.round(y) * width + Math.round(x)) * 4, (Math.round(y) * width + Math.round(x)) * 4 + 3)
const isNear = (one, other, slack = 40) => one.every((value, channel) => Math.abs(value - other[channel]) <= slack)
const copied = () => app.evaluate(async ({ clipboard }) => {
  const [held] = await clipboard.read()
  if (!held?.types.includes('image/png')) return null
  return [...new Uint8Array(await (await held.getType('image/png')).arrayBuffer())]
})
const copyWords = (words) => app.evaluate(({ clipboard }, text) => clipboard.writeText(text), words)
const copiedWords = () => app.evaluate(({ clipboard }) => clipboard.readText())
const get = (id) => library.evaluate((wanted) => window.crumbs.get(wanted), id)
const newest = async () => (await library.evaluate(() => window.crumbs.query({ limit: 1 }))).items[0]
const savePicture = (width, height, extra = {}) => library.evaluate(async ([w, h, more]) => {
  const canvas = new OffscreenCanvas(w, h)
  const pen = canvas.getContext('2d')
  pen.fillStyle = '#f2f3f5'
  pen.fillRect(0, 0, w, h)
  pen.fillStyle = '#27303a'
  for (let row = 0; row < 8; row++) pen.fillRect(w * 0.08, h * (0.1 + row * 0.1), w * (0.3 + (row % 3) * 0.15), h * 0.03)
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: more.type ?? 'image/png' })).arrayBuffer())
  return window.crumbs.save({ kind: 'image', bytes, title: more.title, isPrivate: more.isPrivate })
}, [width, height, extra])
const editor = () => library.getByRole('region', { name: 'Mark up' })
const tool = (name) => editor().getByRole('button', { name, exact: true })
const marks = () => editor().locator('[data-mark]')
const placeOf = async () => {
  const { x, y, width, height } = await editor().getByRole('application', { name: 'Picture' }).locator('img').boundingBox()
  return (across, down) => [x + width * across, y + height * down]
}
const drag = async (from, to, steps = 6) => {
  const at = await placeOf()
  await library.mouse.move(...at(...from))
  await library.mouse.down()
  await library.mouse.move(...at(...to), { steps })
  await library.mouse.up()
}
const click = async (across, down) => library.mouse.click(...(await placeOf())(across, down))
const openItem = async (id) => {
  await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, id)
  await library.getByRole('dialog').getByRole('button', { name: 'Mark up' }).waitFor()
}
const openMarkup = async (id) => {
  await openItem(id)
  await library.keyboard.press('m')
  await tool('Done').waitFor()
}
const isClosed = () => editor().waitFor({ state: 'detached' })
const done = async () => {
  await tool('Done').click()
  await isClosed()
}
const breakDisk = () => app.evaluate(() => {
  const files = process.getBuiltinModule('node:fs/promises')
  const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
  const { open } = files
  files.open = async () => { throw new Error('The disk is full.') }
  syncBuiltinESMExports()
  globalThis.repairDisk = () => {
    files.open = open
    syncBuiltinESMExports()
  }
})
const repairDisk = () => app.evaluate(() => globalThis.repairDisk())

try {
  await launch()
  await library.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: true }))
  await library.reload()
  const permission = await library.evaluate(() => window.crumbs.screenPermission())
  const isRoomy = await app.evaluate(({ screen }, needed) => screen.getPrimaryDisplay().bounds.width >= needed, PAGE.x + 1000 + 120)
  const canCapture = ['granted', 'not-needed'].includes(permission) && isRoomy
  let captured

  if (canCapture) await step('a new capture opens for marking up, and Done replaces the copied picture', async () => {
    await app.evaluate(async ({ BrowserWindow }, { file, at }) => {
      const window = new BrowserWindow({ ...at, width: 1000, height: 700, frame: false, title: 'Crumbs test page', webPreferences: { partition: 'another-app', backgroundThrottling: false } })
      await window.loadFile(file)
      window.show()
    }, { file: join(import.meta.dirname, 'page.html'), at: PAGE })
    await sleep(800)
    captured = await capture([420, 70], [600, 220])
    const plain = await until('the plain copy', copied)
    const dock = app.windows().find((window) => window.url().includes('#dock'))
    await dock.getByRole('button', { name: 'Mark up', exact: true }).waitFor()
    await dock.keyboard.press(`${MOD}+Enter`)
    await tool('Done').waitFor()
    assert.equal(await tool('Arrow').getAttribute('aria-pressed'), 'true')
    await until('the note bar gone', async () => !(await isShown('#dock')))
    await drag([0.2, 0.2], [0.8, 0.7])
    await library.screenshot({ path: join(shots, 'capture-arrow.png') })
    await library.keyboard.press(`${MOD}+Enter`)
    await isClosed()
    const item = await newest()
    assert.match(item.image, /\?v=/)
    const marked = await pixelsOf(item.image)
    assert.deepEqual([marked.width, marked.height], [180, 150])
    assert.ok(isNear(colorAt(marked, 90, 67.5), RED), colorAt(marked, 90, 67.5).join())
    assert.deepEqual(await pixelsOf(await copied()), marked)
    assert.notDeepEqual(marked, await pixelsOf(plain))
    assert.deepEqual(new Uint8Array(await readFile(join(userData, 'library/media', `${item.id}.png`))), await originalBytes(item.id))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('page.html')).close())
    captured = item
  })
  else console.log('--  a new capture opens for marking up (no screen permission or too little room)')

  await step('stored marks reopen, stay editable and survive a restart', async () => {
    const { id } = await savePicture(1000, 700, { title: 'Orders' })
    await openMarkup(id)
    assert.equal(await tool('Select').getAttribute('aria-pressed'), 'true')
    await library.keyboard.press('a')
    await drag([0.2, 0.2], [0.6, 0.2])
    await copyWords('mine')
    await done()
    assert.equal(await copiedWords(), 'mine')
    const first = await get(id)
    assert.ok(isNear(colorAt(await pixelsOf(first.image), 400, 140), RED))
    await app.close()
    await launch()
    await openMarkup(id)
    assert.equal(await marks().count(), 1)
    await click(0.4, 0.2)
    await drag([0.6, 0.2], [0.6, 0.8])
    await done()
    const second = await get(id)
    assert.notEqual(second.image, first.image)
    const moved = await pixelsOf(second.image)
    assert.ok(isNear(colorAt(moved, 400, 350), RED), 'the arrow follows its new end')
    assert.ok(!isNear(colorAt(moved, 400, 140), RED), 'the old arrow is gone')
    assert.equal((await readdir(join(userData, 'library/media'))).filter((name) => name.startsWith(id)).length, 2)
    assert.equal(second.sizeBytes, first.sizeBytes)
  })

  await step('a save that fails keeps the view open with its marks', async () => {
    const { id, image } = await savePicture(800, 600, { title: 'Full disk' })
    await openMarkup(id)
    await library.keyboard.press('a')
    await drag([0.2, 0.2], [0.6, 0.6])
    await breakDisk()
    await tool('Done').click()
    await library.getByText('Could not save your marks').waitFor()
    await library.getByText('The disk is full.').waitFor()
    assert.equal(await marks().count(), 1)
    assert.equal((await get(id)).image, image)
    await library.screenshot({ path: join(shots, 'failed-save.png') })
    await repairDisk()
    await tool('Done').dblclick()
    await isClosed()
    assert.equal(await library.evaluate(async (wanted) => (await window.crumbs.markup(wanted, 0)).revision, id), 1)
    assert.notEqual((await get(id)).image, image)
  })

  assert.deepEqual(errors, [])
  console.log('All markup checks passed')
} finally {
  await app?.close().catch(() => {})
  await desktop?.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => console.log(`    left behind: ${error.message}`))
}

function originalBytes(id) {
  return library.evaluate(async (wanted) => [...(await window.crumbs.originalPicture(wanted, 0)).bytes], id).then((bytes) => new Uint8Array(bytes))
}

async function capture(from, to) {
  const page = (part) => until(`${part} window`, () => app.windows().find((window) => window.url().includes(part)))
  const [button, overlay] = [await page('#button'), await page('#overlay')]
  const point = async ([x, y]) => {
    if (desktop) desktop.input('mousemove', PAGE.x + x, PAGE.y + y)
    else await overlay.mouse.move(PAGE.x + x, PAGE.y + y)
    await sleep(150)
  }
  await library.evaluate(() => window.crumbs.updateSettings({ playsSound: false }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).hide())
  await sleep(300)
  await button.evaluate(() => window.crumbs.capture.open())
  await overlay.locator('.bar').waitFor()
  await until('overlay shown', () => isShown('#overlay'))
  await sleep(300)
  await point(from)
  if (desktop) desktop.input('mousedown', 1)
  else await overlay.mouse.down()
  await point([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2])
  await point(to)
  if (desktop) desktop.input('mouseup', 1)
  else await overlay.mouse.up()
  const dock = await page('#dock')
  await until('note focused', () => dock.evaluate(() => document.hasFocus() && document.activeElement?.tagName === 'INPUT'))
  await dock.getByPlaceholder('Copied. Add a note').waitFor()
}
