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
const only = process.argv[2]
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
  if (only && !name.includes(only)) return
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
  let last = ''
  const { x, y, width, height } = await until('the picture at rest', async () => {
    const box = await editor().getByRole('application', { name: 'Picture' }).locator('img').boundingBox()
    const isAtRest = JSON.stringify(box) === last
    last = JSON.stringify(box)
    return isAtRest && box
  })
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
const isClosed = () => library.locator('section[aria-label="Mark up"]').waitFor({ state: 'detached' })
const done = async () => {
  await tool('Done').click()
  await isClosed()
}
const dismiss = async (words) => {
  const notice = library.getByRole('listitem').filter({ hasText: words }).filter({ has: library.getByRole('button', { name: 'Dismiss notification' }) })
  await notice.getByRole('button', { name: 'Dismiss notification' }).click()
  await notice.waitFor({ state: 'detached' })
}
const breakDisk = () => app.evaluate(() => {
  const files = process.getBuiltinModule('node:fs/promises')
  const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
  const { open } = files
  files.open = async (path) => { throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: 'EACCES' }) }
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
  const isRoomy = await app.evaluate(({ screen }, needed) => screen.getPrimaryDisplay().bounds.width >= needed, PAGE.x + 600 + 120)
  const canCapture = ['granted', 'not-needed'].includes(permission) && isRoomy

  if (canCapture) await step('a new capture opens for marking up, and Done replaces the copied picture', async () => {
    await app.evaluate(async ({ BrowserWindow }, { file, at }) => {
      const window = new BrowserWindow({ ...at, width: 1000, height: 700, frame: false, title: 'Crumbs test page', webPreferences: { partition: 'another-app', backgroundThrottling: false } })
      await window.loadFile(file)
      window.show()
    }, { file: join(import.meta.dirname, 'page.html'), at: PAGE })
    await sleep(800)
    await capture([420, 70], [600, 220])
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
    await copyWords('copied since')
    await library.evaluate((id) => { location.hash = `#/?item=${id}&markup=new` }, item.id)
    await tool('Done').waitFor()
    await drag([0.8, 0.2], [0.2, 0.7])
    await done()
    assert.notEqual((await get(item.id)).image, item.image)
    assert.equal(await copiedWords(), 'copied since')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('page.html')).close())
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
    await library.getByText('Crumbs cannot write to its library folder.').waitFor()
    assert.equal(await marks().count(), 1)
    assert.equal((await get(id)).image, image)
    await dismiss('Crumbs cannot write to its library folder.')
    await repairDisk()
    await tool('Done').dblclick()
    await isClosed()
    assert.equal(await library.evaluate(async (wanted) => (await window.crumbs.markup(wanted, 0)).revision, id), 1)
    assert.notEqual((await get(id)).image, image)
  })

  await step('every tool draws the same on the screen and in the saved picture', async () => {
    const { id } = await savePicture(880, 560, { title: 'All tools' })
    await openMarkup(id)
    await library.keyboard.press('b')
    await drag([0.55, 0.08], [0.9, 0.3])
    await library.keyboard.press('3')
    await library.keyboard.press('Escape')
    await library.keyboard.press('p')
    await drag([0.1, 0.5], [0.3, 0.6])
    await library.keyboard.press('h')
    assert.equal(await tool('Yellow').getAttribute('aria-pressed'), 'true')
    assert.equal(await tool('Black').isDisabled(), true)
    await library.keyboard.press('4')
    assert.equal(await tool('Yellow').getAttribute('aria-pressed'), 'true')
    await drag([0.06, 0.18], [0.6, 0.26])
    await library.keyboard.press('t')
    await click(0.55, 0.5)
    await library.keyboard.type('Move this up')
    await library.keyboard.press('Enter')
    await library.keyboard.type('and make the export button a little wider than it is now, please')
    await library.keyboard.press('Escape')
    await library.keyboard.press('c')
    await click(0.55, 0.08)
    await library.keyboard.type('This total is wrong')
    await click(0.1, 0.8)
    await library.keyboard.type('Name goes here')
    await library.keyboard.press('Escape')
    await library.keyboard.press('Escape')
    assert.deepEqual(await marks().evaluateAll((all) => all.map((mark) => mark.dataset.kind)), ['box', 'pen', 'highlight', 'text', 'comment', 'comment'])
    await library.mouse.move(5, 300)
    await sleep(400)
    await library.screenshot({ path: join(shots, 'all-tools.png') })
    const picture = editor().getByRole('application', { name: 'Picture' }).locator('img')
    const box = await picture.boundingBox()
    const seen = await pixelsOf([...await library.screenshot({ clip: box })])
    await done()
    const saved = await library.evaluate(async ([address, width, height]) => {
      const bitmap = await createImageBitmap(await (await fetch(address)).blob())
      const pen = new OffscreenCanvas(width, height).getContext('2d')
      pen.imageSmoothingQuality = 'high'
      pen.drawImage(bitmap, 0, 0, width, height)
      return { width, height, rgba: [...pen.getImageData(0, 0, width, height).data] }
    }, [(await get(id)).image, seen.width, seen.height])
    let different = 0
    for (let at = 0; at < seen.rgba.length; at += 4) if (!isNear(seen.rgba.slice(at, at + 3), saved.rgba.slice(at, at + 3), 90)) different++
    const share = different / (seen.rgba.length / 4)
    console.log(`    ${(share * 100).toFixed(3)}% of the pixels differ`)
    assert.ok(share < (seen.width === 880 ? 0.001 : 0.015), `${share}`)
    const inside = colorAt(await pixelsOf((await get(id)).image), 264, 123)
    assert.ok(isNear(inside, [138, 100, 32], 45), `the words under a highlight stay dark: ${inside}`)
  })

  await step('comments are listed beside the item, found by search and copied with the picture', async () => {
    const item = (await library.evaluate(() => window.crumbs.query({ text: 'total is wrong' }))).items[0]
    assert.equal(item.title, 'All tools')
    const view = library.getByRole('dialog')
    await view.getByRole('listitem').filter({ hasText: 'Name goes here' }).waitFor()
    await library.screenshot({ path: join(shots, 'item-comments.png') })
    await view.getByRole('button', { name: 'Copy with comments' }).click()
    await library.getByText('Copied', { exact: true }).waitFor()
    const picture = await pixelsOf(await copied())
    assert.equal(picture.width, 880)
    assert.ok(picture.height > 560 + 40, `${picture.height}`)
    const words = await library.evaluate(({ width, height, rgba }) => {
      let dark = 0
      for (let y = 565; y < height; y++) for (let x = 0; x < width; x++) if (rgba[(y * width + x) * 4] < 90) dark++
      return dark
    }, picture)
    assert.ok(words > 200, `${words}`)
    await view.getByRole('button', { name: 'Copy', exact: true }).click()
    await until('the picture alone', async () => (await pixelsOf(await copied())).height === 560)
  })

  await step('keys act on marks and never on the item, and typing keeps its own keys', async () => {
    const before = (await library.evaluate(() => window.crumbs.query({}))).total
    const { id } = await savePicture(1000, 640, { title: 'Keys' })
    await openMarkup(id)
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.4, 0.4])
    const area = () => library.evaluate(() => document.querySelector('[data-mark] path').getBBox().x)
    const start = await area()
    await library.keyboard.press('ArrowRight')
    await library.keyboard.press('Shift+ArrowRight')
    assert.equal(Math.round(await area() - start), 11)
    await library.keyboard.press(`${MOD}+z`)
    assert.equal(Math.round(await area() - start), 0)
    await library.keyboard.press(`${MOD}+Shift+z`)
    assert.equal(Math.round(await area() - start), 11)
    await library.keyboard.press('Backspace')
    assert.equal(await marks().count(), 0)
    await library.keyboard.press('Backspace')
    await library.keyboard.press('ArrowRight')
    await copyWords('pasted by mistake')
    await library.keyboard.press(`${MOD}+v`)
    await library.keyboard.press(`${MOD}+z`)
    assert.equal(await marks().count(), 1)

    await library.keyboard.press('c')
    await click(0.7, 0.7)
    await library.keyboard.type('abc')
    await library.keyboard.press('Backspace')
    await library.keyboard.press(`${MOD}+a`)
    await library.keyboard.press(`${MOD}+c`)
    await until('the words copied', async () => (await copiedWords()) === 'ab')
    await library.keyboard.press('End')
    await library.keyboard.press(`${MOD}+v`)
    const field = editor().getByRole('textbox', { name: 'Comment 1' })
    assert.equal(await field.inputValue(), 'abab')
    assert.equal(await marks().count(), 2)
    await editor().getByRole('button', { name: 'Delete comment 1' }).click()
    assert.equal(await marks().count(), 1)
    await library.keyboard.press(`${MOD}+z`)
    assert.equal(await field.inputValue(), 'abab')

    await library.keyboard.press('v')
    await marks().first().focus()
    assert.equal(await marks().first().getAttribute('aria-pressed'), 'true')
    await library.keyboard.press('Tab')
    assert.equal(await marks().nth(1).getAttribute('aria-pressed'), 'true')
    await library.keyboard.press(`${MOD}+c`)
    await editor().getByRole('button', { name: 'Copied' }).waitFor()
    assert.deepEqual(await pixelsOf(await copied()), await pixelsOf((await get(id)).image))
    await done()
    assert.equal((await library.evaluate(() => window.crumbs.query({}))).total, before + 1)
    assert.ok((await library.evaluate(() => location.hash)).includes(id))
  })

  await step('Escape never saves and asks before marks are lost', async () => {
    const { id, image } = await savePicture(900, 600, { title: 'Leaving' })
    await openMarkup(id)
    await library.keyboard.press('Escape')
    await isClosed()
    await library.keyboard.press('m')
    await tool('Done').waitFor()
    await library.keyboard.press('a')
    await drag([0.2, 0.2], [0.6, 0.6])
    await library.keyboard.press('Escape')
    assert.equal(await tool('Done').isVisible(), true)
    await library.keyboard.press('Escape')
    const ask = library.getByRole('dialog', { name: 'Save your marks?' })
    await ask.waitFor()
    await sleep(300)
    await library.screenshot({ path: join(shots, 'ask.png') })
    await ask.getByRole('button', { name: 'Keep editing' }).click()
    await ask.waitFor({ state: 'detached' })
    assert.equal(await marks().count(), 1)
    await library.evaluate(() => history.back())
    await ask.waitFor()
    assert.equal(await library.locator('[data-mark]').count(), 1)
    await ask.getByRole('button', { name: 'Discard' }).click()
    await isClosed()
    assert.equal((await get(id)).image, image)
    await library.keyboard.press('m')
    await tool('Done').waitFor()
    assert.equal(await marks().count(), 0)
    await library.keyboard.press('a')
    await drag([0.2, 0.2], [0.6, 0.6])
    await library.keyboard.press('Escape')
    await library.keyboard.press('Escape')
    await ask.waitFor()
    await library.keyboard.press('Enter')
    await isClosed()
    assert.notEqual((await get(id)).image, image)
  })

  await step('another item opens once the marks are saved, and search asks first', async () => {
    const { id } = await savePicture(900, 600, { title: 'Held' })
    const other = await savePicture(900, 600, { title: 'Wanted' })
    await openMarkup(id)
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.6, 0.6])
    await app.evaluate(({ BrowserWindow }, wanted) => {
      BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).webContents.send('library:navigate', { view: 'item', id: wanted })
    }, other.id)
    await isClosed()
    await until('the other item', () => library.evaluate((wanted) => location.hash.includes(wanted), other.id))
    assert.match((await get(id)).image, /\?v=/)
    await openMarkup(other.id)
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.6, 0.6])
    await library.keyboard.press(`${MOD}+k`)
    await library.getByRole('dialog', { name: 'Save your marks?' }).getByRole('button', { name: 'Discard' }).click()
    await isClosed()
    assert.equal((await get(other.id)).image, other.image)
  })

  await step('each page has its own marks, and the page on screen is the one copied', async () => {
    const { id, image } = await savePicture(700, 500, { title: 'Pages' })
    await library.evaluate(async (wanted) => {
      const canvas = new OffscreenCanvas(600, 400)
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#d8ecff'
      pen.fillRect(0, 0, 600, 400)
      await window.crumbs.addPages(wanted, [new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())])
    }, id)
    await openMarkup(id)
    await library.keyboard.press('a')
    await drag([0.2, 0.2], [0.6, 0.6])
    await editor().getByRole('button', { name: 'Page 2' }).click()
    await editor().locator('[aria-label="Page 2"][aria-pressed="true"]').waitFor()
    await until('the second page', async () => await marks().count() === 0 && await tool('Done').isVisible())
    assert.notEqual((await get(id)).image, image)
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.6, 0.6])
    await library.screenshot({ path: join(shots, 'pages.png') })
    await done()
    await library.keyboard.press(`${MOD}+c`)
    const second = await until('the second page copied', async () => {
      const picture = await copied()
      const pixels = picture && await pixelsOf(picture)
      return pixels?.width === 600 && pixels
    })
    assert.deepEqual(second, await pixelsOf((await get(id)).pages[0].image))
    assert.ok(isNear(colorAt(second, 240, 80), RED), colorAt(second, 240, 80).join())
  })

  await step('formats stay what they were, and turned photos and clear corners come out right', async () => {
    const saveAs = (type, orientation) => library.evaluate(async ([mime, turned]) => {
      const canvas = new OffscreenCanvas(640, 400)
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#2f7d4f'
      pen.fillRect(40, 40, 560, 320)
      let bytes = new Uint8Array(await (await canvas.convertToBlob({ type: mime })).arrayBuffer())
      if (turned) {
        const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, turned, 0, 0, 0, 0, 0, 0]
        bytes = new Uint8Array([...bytes.subarray(0, 2), ...exif, ...bytes.subarray(2)])
      }
      return window.crumbs.save({ kind: 'image', bytes, title: `${mime} ${turned}` })
    }, [type, orientation])
    for (const [type, orientation] of [['image/png', 0], ['image/jpeg', 0], ['image/jpeg', 6], ['image/webp', 0]]) {
      const { id } = await saveAs(type, orientation)
      await openMarkup(id)
      await library.keyboard.press('b')
      await drag([0.3, 0.3], [0.6, 0.6])
      await done()
      const { image } = await get(id)
      const kept = await library.evaluate(async (address) => (await fetch(address)).headers.get('content-type'), image)
      assert.equal(kept, type === 'image/webp' ? 'image/png' : type)
      const picture = await pixelsOf(image)
      assert.deepEqual([picture.width, picture.height], orientation ? [400, 640] : [640, 400])
      const [red, green] = colorAt(picture, picture.width * 0.45, picture.height * 0.3)
      assert.ok(red - green > 60, `${type} ${orientation}: ${red} ${green}`)
      assert.ok(isNear(colorAt(picture, picture.width * 0.45, picture.height * 0.45), [47, 125, 79], 12), 'the middle of a box stays clear')
      if (type !== 'image/jpeg') assert.equal(picture.rgba[3], 0, 'clear corners stay clear')
    }
  })

  await step('colours outside the usual range are kept', async () => {
    const { id } = await library.evaluate(async () => {
      const canvas = new OffscreenCanvas(400, 300)
      const pen = canvas.getContext('2d', { colorSpace: 'display-p3' })
      pen.fillStyle = 'color(display-p3 0 1 0)'
      pen.fillRect(0, 0, 400, 300)
      return window.crumbs.save({ kind: 'image', title: 'Vivid', bytes: new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()) })
    })
    await openMarkup(id)
    await library.keyboard.press('b')
    await drag([0.3, 0.3], [0.6, 0.6])
    await done()
    const corner = await library.evaluate(async (address) => {
      const bitmap = await createImageBitmap(await (await fetch(address)).blob())
      const pen = new OffscreenCanvas(1, 1).getContext('2d', { colorSpace: 'display-p3' })
      pen.drawImage(bitmap, 0, 0)
      return [...pen.getImageData(0, 0, 1, 1, { colorSpace: 'display-p3' }).data].slice(0, 3)
    }, (await get(id)).image)
    assert.ok(isNear(corner, [0, 255, 0], 4), corner.join())
  })

  await step('what can not be marked up says why, and only the library can read an original', async () => {
    const gif = await library.evaluate(() => window.crumbs.save({ kind: 'image', title: 'Moving', bytes: Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (char) => char.charCodeAt(0)) }))
    await library.evaluate((id) => { location.hash = `#/?item=${id}&markup=saved` }, gif.id)
    await library.getByText('GIFs and moving pictures cannot be marked up.').waitFor()
    await isClosed()
    await dismiss('GIFs and moving pictures cannot be marked up.')
    const { id } = await savePicture(300, 200, { title: 'Original' })
    const dock = app.windows().find((window) => window.url().includes('#dock'))
    if (dock) await assert.rejects(dock.evaluate((wanted) => window.crumbs.originalPicture(wanted, 0), id), /not allowed|not available|Crumbs/i)
  })

  await step('very large and very long pictures are marked and saved in good time', async () => {
    for (const [width, height] of [[5120, 2880], [1200, 32_000], [10_000, 10_000]]) {
      const { id } = await savePicture(width, height, { title: `${width} by ${height}` })
      await openMarkup(id)
      await library.keyboard.press('b')
      await drag([0.2, 0.01], [0.6, 0.015])
      const started = performance.now()
      await done()
      const took = performance.now() - started
      console.log(`    ${width} x ${height} saved in ${Math.round(took)} ms`)
      assert.ok(took < 20_000, `${took}`)
      const { isRed, size } = await library.evaluate(async (address) => {
        const bitmap = await createImageBitmap(await (await fetch(address)).blob())
        const strip = Math.ceil(bitmap.height * 0.03)
        const pen = new OffscreenCanvas(bitmap.width, strip).getContext('2d')
        pen.drawImage(bitmap, 0, 0)
        const { data } = pen.getImageData(0, 0, bitmap.width, strip)
        let found = 0
        for (let at = 0; at < data.length; at += 4) if (data[at] > 200 && data[at + 1] < 90) found++
        return { isRed: found > 100, size: [bitmap.width, bitmap.height] }
      }, (await get(id)).image)
      assert.deepEqual(size, [width, height])
      assert.ok(isRed, `${width} x ${height}`)
    }
  })

  await step('everything fits from wide to narrow, in light and dark', async () => {
    const { id } = await savePicture(1000, 640, { title: 'Fitting' })
    for (const width of [1440, 760]) {
      await app.evaluate(({ BrowserWindow }, wide) => {
        const window = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes('library.html'))
        window.setMinimumSize(400, 400)
        window.setContentSize(wide, 860)
      }, width)
      for (const theme of ['light', 'dark']) {
        await library.emulateMedia({ colorScheme: theme })
        await openMarkup(id)
        if (!(await marks().count())) {
          await library.keyboard.press('a')
          await drag([0.6, 0.6], [0.42, 0.42])
          await library.keyboard.press('c')
          await click(0.7, 0.3)
          await library.keyboard.type('Make this easier to find')
          await library.keyboard.press('Escape')
          await library.keyboard.press('Escape')
        }
        await tool('Arrow').hover()
        await sleep(900)
        await library.screenshot({ path: join(shots, `view-${width}-${theme}.png`) })
        const boxes = await editor().locator('header button').evaluateAll((all) => all.map((one) => {
          const { left, right } = one.getBoundingClientRect()
          return { name: one.getAttribute('aria-label') ?? one.textContent, left, right }
        }).filter(({ left, right }) => right > left).sort((one, other) => one.left - other.left))
        const actual = await library.evaluate(() => innerWidth)
        assert.ok(boxes.length > 14 && boxes[0].left >= 0 && boxes.at(-1).right <= actual - 8, JSON.stringify([actual, boxes.at(-1)]))
        for (let at = 1; at < boxes.length; at++) assert.ok(boxes[at].left >= boxes[at - 1].right - 0.5, `${boxes[at - 1].name} is under ${boxes[at].name}`)
        await done()
        await sleep(300)
        await library.screenshot({ path: join(shots, `item-${width}-${theme}.png`) })
      }
    }
  })

  const libraryWindow = (does) => app.evaluate(({ BrowserWindow }, act) => {
    const window = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes('library.html'))
    if (act === 'reload') window.webContents.reload()
    else window[act]()
  }, does)
  const drawAndComment = async (text) => {
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.6, 0.6])
    await library.keyboard.press('c')
    await click(0.8, 0.3)
    await library.keyboard.type(text)
  }
  const storedKinds = async (id) => (await library.evaluate(async (wanted) => (await window.crumbs.markup(wanted, 0)).marks, id)).map(({ kind }) => kind)
  const inBin = async (id) => !(await get(id))

  if (canCapture) await step('Z in the next capture bins the item with its unsaved marks', async () => {
    await capture([420, 70], [600, 220])
    const dock = app.windows().find((window) => window.url().includes('#dock'))
    await dock.keyboard.press(`${MOD}+Enter`)
    await tool('Done').waitFor()
    await drawAndComment('A long thought')
    const { id } = await newest()
    await (await library.context().newCDPSession(library)).send('Emulation.setFocusEmulationEnabled', { enabled: false })
    await libraryWindow('hide')
    await sleep(300)
    assert.equal(await library.evaluate(() => document.hasFocus()), false)
    await app.windows().find((window) => window.url().includes('#button')).evaluate(() => window.crumbs.capture.open())
    const overlay = app.windows().find((window) => window.url().includes('#overlay'))
    await overlay.locator('.bar').waitFor()
    await until('overlay shown', () => isShown('#overlay'))
    await sleep(300)
    await overlay.keyboard.press('z')
    await until('the item in the bin', () => inBin(id))
    await overlay.keyboard.press('Escape')
    await until('the marks saved', async () => (await storedKinds(id)).length === 2)
    await sleep(6000)
    await libraryWindow('show')
    await libraryWindow('focus')
    await isClosed()
    await library.getByText('Moved to the bin with your marks').waitFor()
    await library.screenshot({ path: join(shots, 'binned.png') })
    await until('the notice gone by itself', async () => !(await library.getByText('Moved to the bin with your marks').count()))
    await library.evaluate((wanted) => window.crumbs.restoreFromBin([wanted]), id)
    await openMarkup(id)
    assert.deepEqual(await marks().evaluateAll((all) => all.map((mark) => mark.dataset.kind)), ['box', 'comment'])
    await library.keyboard.press('Escape')
    await isClosed()
  })

  await step('an item binned from elsewhere keeps its marks, and stays on screen when they cannot be saved', async () => {
    const { id } = await savePicture(900, 600, { title: 'Binned meanwhile' })
    await openMarkup(id)
    await drawAndComment('Still typing')
    await breakDisk()
    await library.evaluate((wanted) => window.crumbs.moveToBin([wanted]), id)
    await library.getByText('Could not save your marks').waitFor()
    await library.getByText('Crumbs cannot write to its library folder.').waitFor()
    assert.equal(await library.getByText('EACCES').count(), 0)
    assert.equal(await marks().count(), 2)
    await library.screenshot({ path: join(shots, 'failed-save.png') })
    await dismiss('Crumbs cannot write to its library folder.')
    await repairDisk()
    await done()
    await library.getByText('Moved to the bin with your marks').waitFor()
    await until('the notice gone by itself', async () => !(await library.getByText('Moved to the bin with your marks').count()))
    await until('the library', () => library.evaluate(() => !location.hash.includes('item=')))
    await library.evaluate((wanted) => window.crumbs.restoreFromBin([wanted]), id)
    assert.deepEqual(await storedKinds(id), ['box', 'comment'])
  })

  await step('an item deleted for good while it is marked up says so and closes by itself', async () => {
    const { id } = await savePicture(900, 600, { title: 'Deleted meanwhile' })
    await openMarkup(id)
    await drawAndComment('Nowhere to go')
    await breakDisk()
    await library.evaluate((wanted) => window.crumbs.moveToBin([wanted]), id)
    await library.getByText('Crumbs cannot write to its library folder.').waitFor()
    await dismiss('Crumbs cannot write to its library folder.')
    await repairDisk()
    await library.evaluate((wanted) => window.crumbs.deleteForever([wanted]), id)
    await tool('Done').click()
    await isClosed()
    await library.getByText('This item was deleted for good').waitFor()
    await until('the library', () => library.evaluate(() => !location.hash.includes('item=')))
  })

  await step('the tutorial and a reload save the marks first', async () => {
    const { id } = await savePicture(900, 600, { title: 'Interrupted' })
    await openMarkup(id)
    await drawAndComment('Before the tutorial')
    await library.keyboard.press('Escape')
    await library.keyboard.press(`${MOD}+,`)
    await library.getByRole('button', { name: 'Show tutorial' }).click()
    await library.getByRole('button', { name: 'Skip tutorial' }).waitFor()
    assert.deepEqual(await storedKinds(id), ['box', 'comment'])
    await library.getByRole('button', { name: 'Skip tutorial' }).click()
    await openMarkup(id)
    await library.keyboard.press('p')
    await drag([0.7, 0.7], [0.9, 0.9])
    await libraryWindow('reload')
    await until('the line saved', async () => (await storedKinds(id).catch(() => [])).length === 3)
    await tool('Done').waitFor()
    assert.equal(await marks().count(), 3)
    await library.keyboard.press('Escape')
    await isClosed()
  })

  await step('the smallest pictures take every mark, and smaller ones say why not', async () => {
    const small = await savePicture(8, 8, { title: 'Small' })
    await openMarkup(small.id)
    await library.keyboard.press('t')
    await click(0.1, 0.1)
    await library.keyboard.type('WWWW')
    await library.keyboard.press('Escape')
    await library.keyboard.press('c')
    await click(0.9, 0.9)
    await library.keyboard.type('Tiny')
    await done()
    assert.deepEqual(await storedKinds(small.id), ['text', 'comment'])
    const tiny = await savePicture(6, 6, { title: 'Tiny' })
    await library.evaluate((id) => { location.hash = `#/?item=${id}&markup=saved` }, tiny.id)
    await library.getByText('This picture is too small to mark up.').waitFor()
    await isClosed()
    await dismiss('This picture is too small to mark up.')
  })

  await step('closing the window saves the marks, and a full disk keeps the window', async () => {
    const { id, image } = await savePicture(900, 600, { title: 'Closing' })
    const isOpen = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((window) => window.webContents.getURL().includes('library.html') && window.isVisible()))
    const close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).close())
    await openMarkup(id)
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.6, 0.6])
    await breakDisk()
    await close()
    await library.getByText('Could not save your marks').waitFor()
    assert.equal(await isOpen(), true)
    assert.equal(await marks().count(), 1)
    void app.evaluate(({ app: crumbs }) => crumbs.quit()).catch(() => {})
    await sleep(1500)
    assert.equal(await isOpen(), true)
    assert.equal((await get(id)).image, image)
    await repairDisk()
    await close()
    await until('the window closed', async () => !(await isOpen()))
    await app.close()
    await launch()
    assert.notEqual((await get(id)).image, image)
  })

  await step('quitting saves the marks first', async () => {
    const { id, image } = await savePicture(900, 600, { title: 'Quitting' })
    await openMarkup(id)
    await library.keyboard.press('c')
    await click(0.5, 0.5)
    await library.keyboard.type('Kept while quitting')
    const gone = app.waitForEvent('close')
    void app.evaluate(({ app: crumbs }) => crumbs.quit()).catch(() => {})
    await gone
    await launch()
    const item = await get(id)
    assert.notEqual(item.image, image)
    assert.equal(item.comments[0].text, 'Kept while quitting')
  })

  if (process.platform !== 'win32') await step('a second SIGTERM after a refused quit saves the marks too', async () => {
    const { id } = await savePicture(900, 600, { title: 'Ended twice' })
    await openMarkup(id)
    await library.keyboard.press('b')
    await drag([0.2, 0.2], [0.6, 0.6])
    await breakDisk()
    const ended = app.process()
    ended.kill('SIGTERM')
    await library.getByText('Could not save your marks').waitFor()
    await sleep(500)
    ended.kill('SIGTERM')
    await sleep(1500)
    assert.equal(ended.signalCode, null, 'a refused quit keeps the app')
    assert.equal(await marks().count(), 1)
    await repairDisk()
    const gone = new Promise((done) => ended.once('exit', (code, signal) => done([code, signal])))
    ended.kill('SIGTERM')
    assert.deepEqual(await gone, [0, null])
    await launch()
    assert.deepEqual(await library.evaluate(async (wanted) => (await window.crumbs.markup(wanted, 0)).marks.map(({ kind }) => kind), id), ['box'])
  })

  assert.deepEqual(errors, [])
  console.log('All markup checks passed')
} finally {
  const running = app?.process()
  const hasQuit = !app || await Promise.race([app.close().then(() => true, () => true), sleep(15_000, false)])
  if (!hasQuit) {
    console.log('    Crumbs did not quit by itself')
    running.kill('SIGKILL')
  }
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
