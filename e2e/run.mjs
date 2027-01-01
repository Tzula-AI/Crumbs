import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'
import { checkEmptyBin, checkScreenshots } from './screenshots.mjs'
import { checkClipboard } from './clipboard.mjs'
import { openPrivateDesktop } from './private-desktop.mjs'

const shots = join(import.meta.dirname, 'shots')
await mkdir(join(shots, 'clipboard'), { recursive: true })
const userData = await mkdtemp(join(tmpdir(), 'crumbs-e2e-'))
const screenshots = join(userData, 'Screenshots')
const packaged = process.env.CRUMBS_APP
const appDir = process.env.CRUMBS_APP_DIR ?? join(import.meta.dirname, '..')
const desktop = process.platform === 'linux' ? await openPrivateDesktop() : null
const PAGE = { x: 120, y: 60 }
const errors = []

const until = async (what, check) => {
  for (let tries = 0; tries < 400; tries++) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}

const step = async (name, run) => {
  const started = performance.now()
  await run().catch((error) => {
    screenShot('failed')
    throw error
  })
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}

const launch = async (startedWith = [], opensLibrary = true) => {
  const args = process.platform === 'linux' ? ['--disable-gpu', '--password-store=basic', ...(process.env.CRUMBS_NO_SANDBOX ? ['--no-sandbox'] : [])] : []
  const options = {
    ...(packaged ? { executablePath: packaged, args: [...args, ...startedWith] } : { args: [...args, appDir, ...startedWith] }),
    env: { ...(desktop?.env ?? process.env), CRUMBS_USER_DATA: userData, CRUMBS_SCREENSHOTS: screenshots }
  }
  const app = process.platform !== 'linux'
    ? await _electron.launch({ ...options, timeout: 20_000 }).catch(() => {
      console.log('    the test tool did not attach, starting again')
      return _electron.launch(options)
    })
    : await _electron.launch(options)
  const page = async (part) => {
    const window = await until(`${part} window`, () => app.windows().find((candidate) => candidate.url().includes(part)))
    window.on('pageerror', (error) => errors.push(`${part}: ${error.message}`))
    window.on('console', (message) => message.type() === 'error' && errors.push(`${part}: ${message.text()}`))
    return window
  }
  return {
    app, library: opensLibrary ? await page('library.html') : null, button: await page('#button'), overlay: await page('#overlay'),
    get dock() { return app.windows().find((window) => window.url().includes('#dock')) }
  }
}

let session = await launch()
const items = (query = {}) => session.library.evaluate((q) => window.crumbs.query(q), query)
const newest = async () => (await items({ limit: 1 })).items[0]
const isShown = (part) => session.app.evaluate(({ BrowserWindow }, wanted) => {
  const window = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes(wanted))
  return !!window && window.isVisible() && window.getOpacity() > 0
}, part)
const popStates = () => session.overlay.evaluate(() => window.pops.map(({ state }) => state))
const screenShot = (name) => {
  try {
    if (process.platform === 'darwin') return void execFileSync('screencapture', ['-x', join(shots, `${name}.png`)])
    if (!desktop) return
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-video_size', '1440x900', '-i', desktop.env.DISPLAY, '-frames:v', '1', join(shots, `${name}.png`)], { env: desktop.env })
  } catch (error) {
    console.log(`    no screenshot of ${name}: ${error.message}`)
  }
}

const colourOnScreen = (x, y) => execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'x11grab', '-video_size', '2x2', '-i', `${desktop.env.DISPLAY}+${Math.round(x)},${Math.round(y)}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'
], { env: desktop.env }).subarray(0, 3).toString('hex')
const press = (key) => (desktop ? desktop.input('key', key) : session.overlay.keyboard.press(key.replace('Return', 'Enter')))
const pointAt = async (x, y) => {
  if (desktop) desktop.input('mousemove', PAGE.x + x, PAGE.y + y)
  else await session.overlay.mouse.move(PAGE.x + x, PAGE.y + y)
  await sleep(150)
}
const mouse = async (action) => {
  if (desktop) desktop.input(action === 'down' ? 'mousedown' : 'mouseup', 1)
  else await session.overlay.mouse[action]()
}
const click = async (x, y) => {
  await pointAt(x, y)
  await mouse('down')
  await mouse('up')
}
const drag = async (from, to) => {
  await pointAt(...from)
  await mouse('down')
  await pointAt((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)
  await pointAt(...to)
  await mouse('up')
}
const KEYBOARD_ARRIVES_MS = 150
const openOverlay = async () => {
  if (desktop) press('ctrl+shift+1')
  else await session.button.evaluate(() => window.crumbs.capture.open())
  await session.overlay.locator('.bar').waitFor()
  await until('overlay shown', () => isShown('#overlay'))
  await until('dock ready', () => session.dock)
  await sleep(250)
}
const untilNoteIsReady = async () => {
  await session.dock.getByRole('textbox', { name: 'Note' }).waitFor()
  await until('note focused', () => session.dock.evaluate(() => document.hasFocus() && document.activeElement?.tagName === 'INPUT'))
  await sleep(KEYBOARD_ARRIVES_MS)
}
const closeNote = async (note = '') => {
  await untilNoteIsReady()
  if (note) await session.dock.keyboard.type(note)
  if (desktop) press('Return')
  else await session.dock.keyboard.press('Enter')
  await until('overlay gone', async () => !(await isShown('#overlay')))
}
const pixelsOf = (picture) => session.library.evaluate(async (from) => {
  const bitmap = await createImageBitmap(typeof from === 'string' ? await (await fetch(from)).blob() : new Blob([new Uint8Array(from)]))
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
  pen.drawImage(bitmap, 0, 0)
  return { width: bitmap.width, height: bitmap.height, rgba: [...pen.getImageData(0, 0, bitmap.width, bitmap.height).data] }
}, picture)
const openTestPage = () => session.app.evaluate(async ({ BrowserWindow }, { file, at }) => {
  const window = new BrowserWindow({ ...at, width: 1000, height: 700, frame: false, title: 'Crumbs test page', webPreferences: { partition: 'another-app', backgroundThrottling: false } })
  await window.loadFile(file)
  window.show()
}, { file: join(import.meta.dirname, 'page.html'), at: PAGE })
const inTestPage = (code) => session.app.evaluate(({ BrowserWindow }, script) =>
  BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('page.html')).webContents.executeJavaScript(script, true), code)
const useTheme = async (theme) => {
  await Promise.all(session.app.windows().filter((window) => !window.url().startsWith('data:')).map((window) => window.emulateMedia({ colorScheme: theme })))
  await sleep(450)
}
const cursorOver = (selector) => session.overlay.locator(selector).evaluate((element) => getComputedStyle(element).cursor)
const countOf = async () => (await items()).total

try {
  const permission = await session.library.evaluate(() => window.crumbs.screenPermission())
  console.log(`screen permission: ${permission}`)
  const isAllowed = ['granted', 'not-needed'].includes(permission)
  const isRoomy = await session.app.evaluate(({ screen }, needed) => screen.getPrimaryDisplay().bounds.width >= needed, PAGE.x + 1000 + 120)
  const canCapture = isAllowed && isRoomy
  const captureStep = canCapture ? step : async (name) => console.log(`--  ${name} (${isAllowed ? 'the screen is too small' : 'no screen permission'})`)
  await until('library shown', () => isShown('library.html'))

  await step('the empty library offers to add something', async () => {
    const { library } = session
    await library.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: true }))
    await library.reload()
    await library.getByRole('button', { name: 'Add something' }).waitFor()
    for (const theme of ['dark', 'light']) {
      await useTheme(theme)
      screenShot(`clipboard/empty-library-${theme}`)
    }
    await library.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: false }))
    await library.reload()
  })

  await captureStep('the tutorial saves its practice picture and finds it again', async () => {
    const tutorial = session.library
    await tutorial.getByRole('button', { name: 'Continue' }).click()
    await tutorial.getByRole('button', { name: 'Set up later' }).click()
    const picture = tutorial.locator('img[data-practice]')
    await picture.waitFor()
    await sleep(600)
    const box = await picture.boundingBox()
    const content = await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).getContentBounds())
    const middle = [content.x + box.x + box.width / 2 - PAGE.x, content.y + box.y + box.height / 2 - PAGE.y]
    if (desktop) await until('the picture on the screen', () => /^b[0-9a-f]4[0-9a-f]2/.test(colourOnScreen(content.x + box.x + box.width / 2, content.y + box.y + box.height * 0.96)))
    await sleep(400)
    await openOverlay()
    await pointAt(...middle)
    await session.overlay.locator('.part').waitFor()
    screenShot('tutorial-overlay')
    await click(...middle)
    await closeNote('my first save')
    await tutorial.getByRole('heading', { name: 'Saved' }).waitFor()
    await tutorial.getByText('my first save').waitFor()
    screenShot('tutorial-saved')
    const saved = await until('the practice save named', async () => {
      const item = await newest()
      return item.title === 'Kite over orange hills' && item
    })
    assert.deepEqual([saved.note, saved.tags], ['my first save', ['practice', 'kite', 'hills']])
    assert.ok(Math.abs(saved.width - box.width) <= 4 && Math.abs(saved.height - box.height) <= 4, `${saved.width}x${saved.height} of ${box.width}x${box.height}`)
    await tutorial.getByRole('button', { name: 'Next', exact: true }).click()
    await tutorial.getByRole('searchbox', { name: 'Search' }).fill('orange kite')
    await tutorial.getByRole('listitem').filter({ hasText: 'Kite over orange hills' }).waitFor()
    screenShot('tutorial-found')
    assert.equal((await items({ text: 'orange kite' })).items[0].id, saved.id)
    await tutorial.getByRole('button', { name: 'Next', exact: true }).click()
    await tutorial.getByRole('heading', { name: 'Add your screenshots' }).waitFor()
    screenShot('tutorial-screenshots')
    await tutorial.getByRole('button', { name: 'Not now' }).click()
    assert.equal((await session.library.evaluate(() => window.crumbs.settings())).addsScreenshots, false)
    await tutorial.getByRole('heading', { name: 'Add Crumbs to your browser' }).waitFor()
    screenShot('tutorial-extension')
    await tutorial.getByRole('button', { name: /^(Not now|Next)$/ }).click()
    await tutorial.getByRole('heading', { name: 'The overlay saves more' }).waitFor()
    await sleep(500)
    screenShot('clipboard/tutorial')
    assert.equal((await session.library.evaluate(() => window.crumbs.extensionStatus())).isOn, false)
  })
  await openTestPage()
  await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).hide())
  if (desktop) await until('test page on the screen', () => colourOnScreen(PAGE.x + 160, PAGE.y + 120) === '2743d8')
  await sleep(800)

  if (!isAllowed) await step('without permission the shortcut says so', async () => {
    await session.button.evaluate(() => window.crumbs.capture.open())
    await session.dock.getByRole('button', { name: 'Allow access' }).waitFor()
  })

  await captureStep('the shortcut opens the overlay and outlines the part under the pointer', async () => {
    if (desktop) desktop.input('mousemove', PAGE.x + 100, PAGE.y + 100)
    await openOverlay()
    await pointAt(160, 120)
    await session.overlay.locator('.part').waitFor()
    screenShot('overlay')
    await session.overlay.locator('.bar kbd').first().waitFor()
  })

  await captureStep('the pointer is a cross for pictures, and an arrow over the controls and for video', async () => {
    assert.deepEqual([await cursorOver('.overlay'), await cursorOver('.bar'), await cursorOver('.bar button >> nth=0')], ['crosshair', 'default', 'default'])
    press('v')
    await session.overlay.locator('.overlay[data-mode="video"]').waitFor()
    assert.equal(await cursorOver('.overlay'), 'default')
    press('v')
    await session.overlay.locator('.overlay[data-mode="part"]').waitFor()
    assert.equal(await cursorOver('.overlay'), 'crosshair')
  })

  await captureStep('a click saves the detected part with its note', async () => {
    await click(160, 120)
    await closeNote('warm office light')
    const item = await until('note kept', async () => (await items({ text: 'warm office' })).items[0])
    assert.equal(item.type, 'image')
    assert.ok(Math.abs(item.width - 260) <= 2 && Math.abs(item.height - 140) <= 2, `${item.width}x${item.height}`)
    const { rgba } = await pixelsOf(item.image)
    const middle = (Math.floor(item.height / 2) * item.width + Math.floor(item.width / 2)) * 4
    assert.deepEqual(rgba.slice(middle, middle + 3), [0x27, 0x43, 0xd8])
  })

  await captureStep('scrolling up takes the bigger part around it', async () => {
    await openOverlay()
    await pointAt(160, 125)
    await session.overlay.locator('.part').waitFor()
    if (desktop) desktop.input('click', 4)
    else await session.overlay.mouse.wheel(0, -100)
    await session.overlay.locator('.part-label span[data-on]').nth(0).waitFor()
    await sleep(250)
    screenShot('bigger-part')
    await click(160, 126)
    await closeNote()
    const item = await newest()
    assert.ok(Math.abs(item.width - 300) <= 2 && Math.abs(item.height - 260) <= 2, `${item.width}x${item.height}`)
  })

  await captureStep('a drag saves exactly that area', async () => {
    const before = await countOf()
    await openOverlay()
    await session.app.evaluate(({ clipboard }) => clipboard.writeText('copied before'))
    await session.overlay.evaluate(() => {
      window.pops = []
      const { start } = OscillatorNode.prototype
      OscillatorNode.prototype.start = function (...when) {
        window.pops.push(this.context)
        return start.apply(this, when)
      }
    })
    await drag([420, 70], [600, 220])
    await until('one sound played to its end', async () => (await popStates()).join() === 'closed')
    await session.dock.getByPlaceholder('Copied. Add a note').waitFor()
    screenShot('copied')
    await closeNote()
    await until('saved', async () => (await countOf()) > before)
    const item = await newest()
    assert.deepEqual([item.width, item.height], [180, 150])
    const copied = await session.app.evaluate(async ({ clipboard }) => {
      const [held] = await clipboard.read()
      return { types: held.types, png: [...new Uint8Array(await (await held.getType('image/png')).arrayBuffer())] }
    })
    assert.ok(!copied.types.includes('text/plain'), copied.types.join())
    const pasted = await pixelsOf(copied.png)
    assert.deepEqual(pasted, await pixelsOf(item.image))
    const { rgba } = await pixelsOf(item.image)
    let wrong = 0
    for (let y = 0; y < 150; y++) {
      for (let x = 0; x < 180; x++) {
        const at = (y * 180 + x) * 4
        const wanted = [x + 20, y + 30, ((x + 20) * 7 + (y + 30) * 13) & 255]
        if (wanted.some((value, channel) => Math.abs(rgba[at + channel] - value) > (desktop ? 0 : 3))) wrong++
      }
    }
    assert.equal(wrong, 0)
  })

  await captureStep('R repeats the last area', async () => {
    const before = await countOf()
    await session.library.evaluate(() => window.crumbs.updateSettings({ playsSound: false }))
    await openOverlay()
    const again = session.overlay.getByRole('button', { name: 'Same area again' })
    await again.waitFor()
    assert.equal(await session.overlay.locator('.last-area').count(), 0)
    await again.hover()
    await session.overlay.locator('.last-area').waitFor()
    press('r')
    await closeNote()
    const item = await newest()
    assert.deepEqual([await countOf(), item.width, item.height], [before + 1, 180, 150])
    assert.equal((await popStates()).length, 1)
    await session.library.evaluate(() => window.crumbs.updateSettings({ playsSound: true }))
  })

  await captureStep('a moving picture is seen as a video and one click records it', async () => {
    const before = await countOf()
    await openOverlay()
    await pointAt(660, 490)
    await session.overlay.locator('.part-label span[data-on]', { hasText: 'Video' }).waitFor()
    screenShot('moving-picture')
    await click(660, 491)
    await session.dock.getByRole('button', { name: 'Stop' }).waitFor()
    await sleep(1200)
    await session.dock.getByRole('button', { name: 'Stop' }).click()
    await until('clip saved', async () => (await countOf()) === before + 1)
    await closeNote()
    const item = await newest()
    assert.equal(item.type, 'video')
    assert.ok(Math.abs(item.width - 480) <= 4 && Math.abs(item.height - 270) <= 4, `${item.width}x${item.height}`)
  })

  await captureStep('E freezes what was on the screen', async () => {
    await openOverlay()
    press('e')
    await session.overlay.locator('.still').waitFor()
    await inTestPage(`document.getElementById('swatch').style.background = '#ff0000'`)
    await sleep(200)
    await click(160, 120)
    await closeNote()
    const { width, height, rgba } = await pixelsOf((await newest()).image)
    const middle = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4
    assert.deepEqual(rgba.slice(middle, middle + 3), [0x27, 0x43, 0xd8])
    await inTestPage(`document.getElementById('swatch').style.background = '#2743d8'`)
  })

  await captureStep('the magnifier saves the colour under the pointer', async () => {
    await openOverlay()
    press('c')
    await pointAt(200, 100)
    await session.overlay.getByText('#2743D8').waitFor()
    screenShot('colour')
    await click(200, 100)
    await closeNote()
    const item = await until('the colour saved', async () => { const item = await newest(); return item.type === 'colour' && item })
    assert.equal(item.colorsByDominance[0], '#2743d8')
  })

  await captureStep('undo takes back the save, in the field and later in the overlay', async () => {
    const before = await countOf()
    await openOverlay()
    await click(160, 120)
    await untilNoteIsReady()
    if (desktop) press('ctrl+z')
    else await session.dock.keyboard.press('ControlOrMeta+z')
    await session.dock.getByText('Removed').waitFor()
    await until('taken back', async () => (await countOf()) === before)
    await openOverlay()
    press('z')
    await session.overlay.getByText('Removed').waitFor()
    await until('last save taken back', async () => (await countOf()) === before - 1)
    press('Escape')
    await until('overlay gone', async () => !(await isShown('#overlay')))
  })

  await captureStep('Shift-click keeps adding pages to one save', async () => {
    const before = await countOf()
    for (const pages of [1, 2, 3]) {
      await openOverlay()
      await pointAt(160, 120 + pages)
      if (desktop) desktop.input('keydown', 'shift', 'click', '1', 'keyup', 'shift')
      else await session.overlay.keyboard.down('Shift').then(() => click(160, 120)).then(() => session.overlay.keyboard.up('Shift'))
      await until(`${pages} pages waiting`, async () => (await session.dock.locator('.pages .thumb').count()) === pages)
    }
    screenShot('pages')
    await session.dock.getByRole('button', { name: 'Done' }).click()
    const item = await until('pages kept', async () => {
      const saved = await newest()
      return saved.pages.length === 2 && saved
    })
    assert.equal(await countOf(), before + 1)
    const { width } = await pixelsOf(item.pages[1].image)
    assert.equal(width, item.pages[1].width)
    await session.dock.getByRole('button', { name: 'Mark up', exact: true }).waitFor()
    await closeNote('three of them')
    await until('the note on all pages', async () => (await newest()).note === 'three of them')
  })

  await captureStep('Tab puts the save on a new board', async () => {
    await openOverlay()
    await click(160, 120)
    await untilNoteIsReady()
    await session.dock.keyboard.type('for the fair')
    await session.dock.keyboard.press('Tab')
    await session.dock.keyboard.type('Posters')
    await sleep(200)
    screenShot('boards')
    await session.dock.keyboard.press('Enter')
    await session.dock.getByRole('button', { name: 'On Posters' }).waitFor()
    await closeNote()
    await until('on the board', async () => (await session.library.evaluate(() => window.crumbs.boards())).some(({ name, count }) => name === 'Posters' && count === 1))
    assert.equal((await newest()).note, 'for the fair')
  })

  await captureStep('four idle seconds keep the save and its note', async () => {
    await openOverlay()
    await click(160, 120)
    await until('note focused', () => session.dock.evaluate(() => document.hasFocus() && document.activeElement?.tagName === 'INPUT'))
    await session.dock.keyboard.type('left alone')
    const started = performance.now()
    await session.dock.getByRole('button', { name: 'Saved. Open in Crumbs' }).waitFor()
    assert.ok(performance.now() - started > 3500)
    await until('note kept', async () => (await newest()).note === 'left alone')
  })

  await captureStep('a save that fails while the overlay is open is reported afterwards', async () => {
    await session.app.evaluate(() => {
      const files = process.getBuiltinModule('node:fs/promises')
      const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
      const { open } = files
      files.open = async () => {
        await new Promise((done) => setTimeout(done, 2500))
        throw new Error('The disk is full.')
      }
      syncBuiltinESMExports()
      globalThis.repairDisk = () => {
        files.open = open
        syncBuiltinESMExports()
      }
    })
    const before = await countOf()
    await openOverlay()
    await click(160, 120)
    await closeNote()
    await openOverlay()
    await sleep(3500)
    assert.equal(await isShown('#overlay'), true)
    assert.equal(await session.dock.getByRole('alert').count(), 0)
    press('Escape')
    await session.dock.getByRole('alert').filter({ hasText: 'The disk is full.' }).waitFor()
    assert.equal(await isShown('#dock'), true)
    assert.equal(await countOf(), before)
    await session.app.evaluate(() => globalThis.repairDisk())
    await until('message gone', async () => !(await isShown('#dock')))
  })

  await captureStep('a region is recorded with sound', async () => {
    await inTestPage('window.playTone()')
    await openOverlay()
    press('v')
    await drag([40, 360], [360, 600])
    await session.dock.getByRole('button', { name: 'Stop' }).waitFor()
    await until('recording', async () => (await session.dock.locator('time').textContent()) !== '0:00')
    screenShot('recording')
    await sleep(2000)
    if (desktop) press('Return')
    else await session.dock.keyboard.press('Enter')
    await closeNote('the clip')
    await inTestPage('window.stopTone()')
    const item = await until('clip saved', async () => {
      const saved = await newest()
      return saved.type === 'video' && saved.note === 'the clip' && saved
    })
    assert.deepEqual([item.width, item.height], [320, 240])
    assert.ok(item.thumb && item.durationMs > 2500 && item.durationMs < 5000, String(item.durationMs))
    const found = await session.library.evaluate(async ({ media, durationMs }) => {
      const video = Object.assign(document.createElement('video'), { muted: true, crossOrigin: 'anonymous', src: media })
      await new Promise((done, fail) => { video.onloadeddata = done; video.onerror = () => fail(new Error('The clip does not play')) })
      const duration = video.duration
      const sought = new Promise((done) => (video.onseeked = done))
      video.currentTime = duration / 2
      await sought
      const pen = new OffscreenCanvas(video.videoWidth, video.videoHeight).getContext('2d')
      pen.drawImage(video, 0, 0)
      const bytes = await (await fetch(media)).arrayBuffer()
      const sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes)
      const partial = await fetch(media, { headers: { Range: 'bytes=100-199' } })
      return {
        duration, sought: video.currentTime, corner: [...pen.getImageData(4, 4, 1, 1).data], edge: [...pen.getImageData(315, 235, 1, 1).data], wanted: durationMs / 1000,
        loudest: sound.getChannelData(0).reduce((peak, value) => Math.max(peak, Math.abs(value)), 0), partial: [partial.status, (await partial.arrayBuffer()).byteLength]
      }
    }, item)
    assert.ok(Math.abs(found.duration - found.wanted) < 0.1, JSON.stringify(found))
    assert.ok(Math.abs(found.sought - found.duration / 2) < 0.1, JSON.stringify(found))
    for (const [red, green, blue] of [found.corner, found.edge]) assert.ok(red > 190 && green < 80 && blue < 70, JSON.stringify(found))
    assert.ok(found.loudest > 0.2, `The tone is too quiet: ${found.loudest}`)
    assert.deepEqual(found.partial, [206, 100])
  })

  await captureStep('sound alone is recorded with its waveform', async () => {
    await inTestPage('window.playTone()')
    await openOverlay()
    press('a')
    await until('recording', async () => (await session.dock.locator('time').textContent().catch(() => '')) === '0:01')
    screenShot('sound')
    press(desktop ? 'ctrl+shift+1' : 'Enter')
    if (!desktop) await session.dock.getByRole('button', { name: 'Stop' }).click()
    await closeNote()
    await inTestPage('window.stopTone()')
    const item = await until('sound saved', async () => {
      const saved = await newest()
      return saved.type === 'sound' && saved
    })
    assert.equal(item.waveform.length, 72)
    assert.ok(Math.max(...item.waveform) === 1 && item.waveform.filter((bar) => bar > 0.8).length > 50)
  })

  await captureStep('a cancelled recording leaves the next one working', async () => {
    const before = await countOf()
    await openOverlay()
    press('v')
    await drag([40, 360], [360, 600])
    await until('recording', async () => (await session.dock.locator('time').textContent().catch(() => '')) === '0:01')
    await session.dock.getByRole('button', { name: 'Cancel' }).click()
    await session.overlay.locator('.bar').waitFor()
    await sleep(400)
    press('v')
    await drag([40, 360], [360, 600])
    await until('recording again', async () => (await session.dock.locator('time').textContent().catch(() => '')) === '0:01')
    if (desktop) press('Return')
    else await session.dock.keyboard.press('Enter')
    await closeNote()
    await until('clip saved', async () => (await countOf()) === before + 1)
  })

  await step('files, text and links dropped on the button become the right kinds', async () => {
    const before = await countOf()
    const drop = (what) => session.button.evaluate(async (wanted) => {
      const data = new DataTransfer()
      if (wanted === 'files') {
        const canvas = new OffscreenCanvas(60, 40)
        canvas.getContext('2d').fillRect(0, 0, 60, 40)
        data.items.add(new File([await canvas.convertToBlob()], 'square.png', { type: 'image/png' }))
        data.items.add(new File(['anything at all'], 'plans.xyz'))
        const wav = new DataView(new ArrayBuffer(44 + 16000))
        ;[...'RIFF'].forEach((letter, index) => wav.setUint8(index, letter.charCodeAt(0)))
        ;[...'WAVEfmt '].forEach((letter, index) => wav.setUint8(8 + index, letter.charCodeAt(0)))
        ;[...'data'].forEach((letter, index) => wav.setUint8(36 + index, letter.charCodeAt(0)))
        wav.setUint32(4, 36 + 16000, true); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, 8000, true)
        wav.setUint32(28, 16000, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); wav.setUint32(40, 16000, true)
        for (let at = 0; at < 8000; at++) wav.setInt16(44 + at * 2, Math.sin(at / 3) * 12000, true)
        data.items.add(new File([wav.buffer], 'beep.wav', { type: 'audio/wav' }))
      } else if (wanted === 'link') data.setData('text/uri-list', 'https://example.invalid/chair')
      else data.setData('text/plain', 'Pick two typefaces')
      document.querySelector('.orb').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
    }, what)
    await drop('files')
    await until('three files', async () => (await countOf()) === before + 3)
    await drop('link')
    await until('a link', async () => (await countOf()) === before + 4)
    await drop('text')
    await until('a note', async () => (await countOf()) === before + 5)
    const kinds = (await items({ limit: 5 })).items.map(({ type }) => type).sort()
    assert.deepEqual(kinds, ['file', 'image', 'link', 'note', 'sound'])
  })

  await checkScreenshots({ session, step, until, items, newest, countOf, folder: screenshots, restart: async () => {
    await session.app.close()
    return (session = await launch())
  } })

  await checkClipboard({
    session, desktop, step, until, press, items, newest, countOf, isShown, screenShot, useTheme, untilNoteIsReady, closeNote, folder: userData
  })

  await step('sent to an agent, saves arrive as files with their details', async () => {
    await session.app.evaluate(({ app, shell }) => {
      app.getApplicationNameForProtocol = (link) => ({ 'codex://': 'Codex', 'antigravity://': 'Antigravity' })[link] ?? ''
      shell.openExternal = async (link) => { globalThis.sentLink = link }
    })
    const item = await newest()
    const sent = await session.library.evaluate(async (id) => [await window.crumbs.agentApps(), await window.crumbs.sendToAgent('codex', [id])], item.id)
    assert.deepEqual(sent, [['codex'], { sent: 1, keptPrivate: 0 }])
    const link = new URL(await session.app.evaluate(() => globalThis.sentLink))
    const folder = link.searchParams.get('path')
    assert.ok(link.href.startsWith('codex://new?') && link.searchParams.get('prompt').includes(folder), link.href)
    assert.ok((await readFile(join(folder, 'crumbs.md'), 'utf8')).startsWith('# Saved in Crumbs'))
    const toAntigravity = () => session.library.evaluate((id) => window.crumbs.sendToAgent('antigravity', [id]).then(() => 'sent', (error) => error.message), item.id)
    assert.match(await toAntigravity(), /in Settings first/)
    await session.library.evaluate(() => window.crumbs.updateSettings({ sendsToAntigravity: true }))
    assert.deepEqual(await session.library.evaluate(() => window.crumbs.agentApps()), ['codex', 'antigravity'])
    assert.equal(await toAntigravity(), 'sent')
    const draft = new URL(await session.app.evaluate(() => globalThis.sentLink))
    assert.ok(draft.href.startsWith('antigravity://open?') && draft.searchParams.get('prompt').includes('crumbs.md'), draft.href)
    await session.library.evaluate(() => window.crumbs.updateSettings({ sendsToAntigravity: false }))
    assert.match(await toAntigravity(), /in Settings first/)
  })

  await step('a transparent picture gets a light thumbnail and copies', async () => {
    const id = await session.library.evaluate(async () => {
      const canvas = new OffscreenCanvas(300, 200)
      canvas.getContext('2d').fillRect(100, 50, 100, 100)
      const blob = await canvas.convertToBlob({ type: 'image/webp' })
      return (await window.crumbs.save({ kind: 'image', bytes: new Uint8Array(await blob.arrayBuffer()) })).id
    })
    const { rgba, width } = await pixelsOf(`media://thumb/${id}`)
    assert.ok(rgba[(width * 2 + 2) * 4] > 245)
    await session.library.evaluate((item) => window.crumbs.copyItem(item), id)
    const windowId = await session.library.evaluate(async () => {
      const canvas = new OffscreenCanvas(300, 200)
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#204060'
      pen.beginPath()
      pen.roundRect(0, 0, 300, 200, 20)
      pen.fill()
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      return (await window.crumbs.save({ kind: 'image', bytes: new Uint8Array(await blob.arrayBuffer()) })).id
    })
    const shot = await pixelsOf(`media://thumb/${windowId}`)
    assert.equal(shot.rgba[3], 0)
    assert.equal(shot.rgba[(shot.width * 100 + 150) * 4 + 3], 255)
    await session.library.evaluate((items) => window.crumbs.moveToBin(items), [id, windowId])
  })

  if (canCapture) await step('copying a video copies its file', async () => {
    const video = (await items({ types: ['video'], limit: 1 })).items[0]
    await session.library.evaluate((id) => { location.hash = `#/?item=${id}` }, video.id)
    const opened = session.library.getByRole('dialog')
    await opened.getByRole('button', { name: 'Copy', exact: true }).click()
    await opened.getByRole('button', { name: 'Copied' }).waitFor()
    screenShot('copied-video')
    const copied = await session.app.evaluate(async ({ clipboard }) => (await (await clipboard.read())[0].getType('text/uri-list')).text())
    assert.equal((await stat(fileURLToPath(copied.trim()))).size, video.sizeBytes)
    await opened.getByRole('button', { name: 'Back' }).click()
    await opened.waitFor({ state: 'detached' })
  })

  await captureStep('clicking the picture in the note bar opens it with its note', async () => {
    const before = await countOf()
    await openOverlay()
    await click(160, 120)
    await untilNoteIsReady()
    await session.dock.keyboard.type('opened from the bar')
    const picture = session.dock.getByRole('button', { name: 'Open in Crumbs', exact: true })
    await picture.hover()
    screenShot('note-bar')
    await picture.click()
    const opened = session.library.getByRole('dialog')
    await opened.getByRole('textbox', { name: 'Note' }).waitFor()
    assert.equal(await opened.getByRole('textbox', { name: 'Note' }).inputValue(), 'opened from the bar')
    assert.equal(await countOf(), before + 1)
    assert.ok((await session.library.evaluate(() => location.hash)).includes((await newest()).id))
    await until('bar gone', async () => !(await isShown('#dock')))
    screenShot('opened-from-bar')
    await opened.getByRole('button', { name: 'Back' }).click()
    await opened.waitFor({ state: 'detached' })
  })

  await step('a three hour sound keeps its player without filling the memory', async () => {
    const saved = await session.library.evaluate(async () => {
      const rate = 8000
      const length = rate * 3 * 60 * 60
      const head = new DataView(new ArrayBuffer(44))
      const text = (at, letters) => [...letters].forEach((letter, index) => head.setUint8(at + index, letter.charCodeAt(0)))
      text(0, 'RIFF'); text(8, 'WAVEfmt '); text(36, 'data')
      head.setUint32(4, 36 + length, true); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, rate, true)
      head.setUint32(28, rate, true); head.setUint16(32, 1, true); head.setUint16(34, 8, true); head.setUint32(40, length, true)
      const [item] = await window.crumbs.saveFiles([new File([head.buffer, new Uint8Array(length).fill(128)], 'talk.wav', { type: 'audio/wav' })])
      return { type: item.type, durationMs: item.durationMs, media: item.media }
    })
    assert.deepEqual([saved.type, saved.durationMs, Boolean(saved.media)], ['sound', 3 * 60 * 60 * 1000, true])
    const largest = await session.app.evaluate(({ app }) => Math.max(...app.getAppMetrics().filter(({ type }) => type === 'Tab').map(({ memory }) => memory.peakWorkingSetSize / 1024)))
    assert.ok(largest < 1500, `${Math.round(largest)} MB`)
  })

  await step('words typed just before Next, Back, closing or quitting are kept', async () => {
    await session.library.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: true }))
    await session.library.reload()
    await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).show())
    const save = (text) => session.library.evaluate((words) => window.crumbs.save({ kind: 'text', text: words }), text)
    const [first, second] = [await save('First words'), await save('Second words')]
    const read = (id) => session.library.evaluate((wanted) => window.crumbs.get(wanted), id)
    const words = () => session.library.getByRole('dialog').getByRole('textbox', { name: 'Note' })
    const type = async (id, text) => {
      await session.library.locator(`[data-id="${id}"]`).getByRole('button').first().click()
      await until('the note', async () => (await words().inputValue().catch(() => '')) !== '')
      await words().fill(text)
    }
    const back = async () => {
      await session.library.getByRole('button', { name: 'Back', exact: true }).click()
      await until('the library', async () => !(await session.library.getByRole('dialog').count()))
    }

    await type(second.id, 'Second, then Next')
    await session.library.getByRole('button', { name: 'Next', exact: true }).click()
    assert.equal((await read(second.id)).note, 'Second, then Next')
    await back()
    await type(first.id, 'First, then Back')
    await back()
    assert.equal((await read(first.id)).note, 'First, then Back')

    await type(first.id, 'First, then quit')
    await session.app.close()
    session = await launch()
    assert.equal((await read(first.id)).note, 'First, then quit')

    await session.library.locator(`[data-id="${first.id}"]`).getByRole('button').first().click()
    const panel = session.library.getByRole('dialog')
    await panel.getByRole('textbox', { name: 'Add tag' }).fill('unfinished')
    await session.app.close()
    session = await launch()
    assert.deepEqual((await read(first.id)).tags, ['unfinished'])

    await session.library.locator(`[data-id="${first.id}"]`).getByRole('button').first().click()
    await session.library.getByRole('dialog').getByRole('button', { name: /^Title:/ }).click()
    await session.library.getByRole('textbox', { name: 'Title' }).fill('A title still open')
    await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).close())
    await until('the window to close', async () => session.library.isClosed() || (process.platform === 'darwin' && !(await isShown('library.html'))))
    await session.app.close()
    session = await launch()
    assert.equal((await read(first.id)).title, 'A title still open')
    await session.library.evaluate((ids) => window.crumbs.moveToBin(ids), [first.id, second.id])
  })

  await step('a selection goes into a new board and a new style, and into the ones there are', async () => {
    const { library } = session
    await library.evaluate(() => { location.hash = '#/' })
    const saved = await library.evaluate(() => Promise.all(['One', 'Two', 'Three'].map((text) => window.crumbs.save({ kind: 'text', text: `${text} to group` }))))
    const choose = async (count) => {
      for (const { id } of saved.slice(0, count)) await library.locator(`[data-id="${id}"] button[data-check]`).click({ force: true })
      return library.getByRole('toolbar', { name: 'Selected items' })
    }
    const inside = async (field, name) => {
      const found = await library.evaluate((wanted) => window.crumbs[wanted](), field)
      return found.find((each) => each.name === name)?.count
    }
    for (const [word, field] of [['board', 'boards'], ['style', 'styles']]) {
      const name = `Grouped ${word}`
      await (await choose(2)).getByRole('button', { name: `Add to ${word}` }).click()
      const isFirst = !(await library.evaluate((wanted) => window.crumbs[wanted](), field)).length
      const naming = library.getByRole('textbox', { name: `Name the new ${word}` })
      const finding = library.getByRole('combobox', { name: `Find a ${word}` })
      await (isFirst ? naming : finding).fill(name)
      await library.keyboard.press('Enter')
      await until(`a ${word} with two`, async () => (await inside(field, name)) === 2)
      await (await choose(3)).getByRole('button', { name: `Add to ${word}` }).click()
      await library.getByRole('option', { name }).filter({ hasText: '2 of 3' }).click()
      await until(`a ${word} with three`, async () => (await inside(field, name)) === 3)
      await library.getByRole('toolbar', { name: 'Selected items' }).waitFor({ state: 'detached' })
    }
    await library.evaluate(async (ids) => {
      const board = (await window.crumbs.boards()).find(({ name }) => name === 'Grouped board')
      await window.crumbs.deleteBoardKeepingItems(board.id)
      await window.crumbs.moveToBin(ids)
    }, saved.map(({ id }) => id))
  })

  await captureStep('quitting while recording keeps the clip', async () => {
    const before = await countOf()
    await openOverlay()
    press('v')
    await drag([40, 360], [360, 600])
    await until('recording', async () => (await session.dock.locator('time').textContent().catch(() => '')) === '0:01')
    await session.app.close()
    session = await launch()
    assert.equal(await countOf(), before + 1)
    assert.equal((await newest()).type, 'video')
  })

  await step('shortcuts are registered and boards survive a restart', async () => {
    const { shortcutCapture, shortcutSearch, shortcutCopied } = await session.library.evaluate(() => window.crumbs.settings())
    const registered = await session.app.evaluate(({ globalShortcut }, keys) => keys.map((key) => globalShortcut.isRegistered(key)), [shortcutCapture, shortcutSearch, shortcutCopied])
    assert.deepEqual(registered, [true, true, true])
    if (!canCapture) return
    const [board] = await session.library.evaluate(() => window.crumbs.boards())
    assert.deepEqual([board.name, board.count], ['Posters', 1])
  })

  await step('Crumbs opened at login stays in the background until it is opened', async () => {
    await session.library.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: true, showButton: true }))
    await session.app.close()
    session = await launch(['--at-login'], false)
    await until('the floating button', () => isShown('#button'))
    await sleep(1500)
    assert.ok(!session.app.windows().some((window) => window.url().includes('library.html')), 'the window opened by itself')
    await session.app.evaluate(({ app }) => void app.emit('second-instance'))
    await until('the window', () => isShown('library.html'))
  })

  session.library = session.app.windows().find((window) => window.url().includes('library.html'))
  await checkEmptyBin({ session, step, until, folder: screenshots })

  assert.deepEqual(errors, [])
  console.log('All app checks passed')
} catch (error) {
  screenShot('failure')
  if (errors.length) console.log(errors)
  throw error
} finally {
  if (process.env.CRUMBS_KEEP_CLIPS) {
    const media = join(userData, 'library/media')
    for (const name of (await readdir(media).catch(() => [])).filter((file) => file.endsWith('.webm') || file.endsWith('.weba'))) {
      execFileSync('cp', [join(media, name), process.env.CRUMBS_KEEP_CLIPS])
    }
  }
  await session.app.close().catch(() => {})
  await desktop?.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => console.log(`    left behind: ${error.message}`))
}
