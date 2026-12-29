import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, readlink, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron, chromium } from 'playwright'
import { testBrowser } from '../test/extension/browser.mjs'
import { openMediaSite } from './media-site.mjs'
import { checkOriginals } from './originals.mjs'
import { openPrivateDesktop } from './private-desktop.mjs'

const EXTENSION = 'chrome-extension://ncgnajpbkkcggjcmgpohpmdggbaaldlg'
const root = join(import.meta.dirname, '..')
const shots = join(import.meta.dirname, 'shots')
const types = { '.html': 'text/html', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.png': 'image/png' }
if (process.platform !== 'linux') throw new Error('This check runs on Linux.')
if (!testBrowser) throw new Error('This check needs Chromium.')
await mkdir(shots, { recursive: true })

const media = await openMediaSite()
const site = createServer(async (request, response) => {
  if (await media.answer(request, response)) return
  const path = normalize(new URL(request.url, 'http://localhost').pathname)
  const file = path === '/feed.html' ? join(root, 'test/extension/feed.html') : join(import.meta.dirname, 'site', path)
  const found = await stat(file).catch(() => null)
  if (!found?.isFile()) return response.writeHead(404).end()
  const strict = { 'Content-Security-Policy': "default-src 'self' 'unsafe-inline'; frame-src chrome-extension:", 'Cross-Origin-Embedder-Policy': 'require-corp' }
  response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Content-Length': found.size, ...(path === '/hostile.html' ? strict : {}) })
  createReadStream(file).pipe(response)
})
await new Promise((done) => site.listen(0, '127.0.0.1', done))
const origin = `http://localhost:${site.address().port}`

const until = async (what, check, tries = 150) => {
  for (let count = 0; count < tries; count++) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}
const step = async (name, run) => {
  const started = performance.now()
  await run()
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}

const desktop = await openPrivateDesktop()
const userData = await mkdtemp(join(tmpdir(), 'crumbs-ext-'))
const profile = join(desktop.env.XDG_CONFIG_HOME, 'chromium')
await mkdir(profile, { recursive: true })
await writeFile(join(profile, 'Local State'), '{}')
const env = { ...desktop.env, HOME: join(desktop.env.XDG_CONFIG_HOME, '..'), CRUMBS_USER_DATA: userData }
const shoot = (name) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-video_size', '1440x900', '-i', desktop.env.DISPLAY, '-frames:v', '1', join(shots, `ext-${name}.png`)], { env: desktop.env })

let app
let library, overlay
const errors = []
async function launchApp() {
  app = await _electron.launch({ args: ['--disable-gpu', '--password-store=basic', root], env })
  const page = async (part) => {
    const window = await until(`${part} window`, () => app.windows().find((candidate) => candidate.url().includes(part)))
    window.on('pageerror', (error) => errors.push(`${part}: ${error.message}`))
    return window
  }
  library = await page('library.html')
  overlay = await page('#overlay')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).hide())
}
const items = (query = {}) => library.evaluate((wanted) => window.crumbs.query(wanted), query)
const newest = async () => (await items({ limit: 1 })).items[0]
const savedAfter = (before) => until('saved', async () => {
  const { items: [item], total } = await items({ limit: 1 })
  return total > before && item
}, 700)
const countOf = async () => (await items()).total
const pixelsOf = (address) => library.evaluate(async (url) => {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob())
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
  pen.drawImage(bitmap, 0, 0)
  return { width: bitmap.width, height: bitmap.height, rgba: [...pen.getImageData(0, 0, bitmap.width, bitmap.height).data] }
}, address)

const reopened = () => readlink(join(userData, 'SingletonLock')).then((lock) => Number(lock.split('-').at(-1)), () => 0)

let browser
try {
  await launchApp()
  let folder
  await step('turning the extension on gives a folder to load', async () => {
    assert.equal((await library.evaluate(() => window.crumbs.extensionStatus())).isOn, false)
    const status = await library.evaluate(() => window.crumbs.setExtensionOn(true))
    folder = status.paths.chromium
    assert.equal(status.isOn, true)
    assert.deepEqual(status.browsersFound, [{ name: 'Chromium', kind: 'chromium', address: 'chrome://extensions', isLasting: true, isClosedOff: false }])
  })

  browser = await chromium.launchPersistentContext(profile, {
    executablePath: testBrowser, headless: false, env: desktop.env, viewport: null, ignoreDefaultArgs: ['--disable-extensions', '--mute-audio'],
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`, '--window-position=100,40', '--window-size=1160,820', '--autoplay-policy=no-user-gesture-required', '--password-store=basic', '--no-first-run']
  })
  const page = browser.pages()[0]
  const status = () => library.evaluate(() => window.crumbs.extensionStatus())

  await step('the extension connects through its host', async () => {
    const { connected } = await until('connected', async () => { const now = await status(); return now.connected.length && now })
    assert.match(connected[0].browser, /Chrom/)
    assert.equal(connected[0].canReadPages, false)
  })

  await step('access to pages is asked in the popup and given in the browser', async () => {
    const popup = await browser.newPage()
    await popup.goto(`${EXTENSION}/popup.html`)
    await popup.getByRole('menuitem', { name: 'Show Crumbs on pages' }).click()
    await sleep(1200)
    shoot('permission')
    desktop.input('key', 'Tab')
    await sleep(150)
    desktop.input('key', 'Return')
    const allowed = () => status().then(({ connected }) => connected[0]?.canReadPages)
    if (!(await until('allowed', allowed, 20).catch(() => false))) {
      shoot('permission-second')
      desktop.input('key', 'Tab')
      desktop.input('key', 'Return')
    }
    await until('allowed', allowed)
    await popup.close()
  })

  const contentCorner = async (zoom = 1) => {
    const [window] = desktop.input('search', '--onlyvisible', '--class', 'chrom').trim().split('\n').slice(-1)
    const extents = execFileSync('xprop', ['-id', window, '_GTK_FRAME_EXTENTS'], { env: desktop.env }).toString().match(/\d+/g)?.map(Number) ?? [0, 0, 0, 0]
    const [, x, y, width, height] = /X=(-?\d+)\nY=(-?\d+)\nWIDTH=(\d+)\nHEIGHT=(\d+)/.exec(desktop.input('getwindowgeometry', '--shell', window)).map(Number)
    const inner = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    assert.ok(Math.abs(width - extents[0] - extents[1] - inner.width * zoom) <= 2)
    return { x: x + extents[0], y: y + height - extents[3] - inner.height * zoom }
  }
  const pointAt = async (selector, dx = 0.5, dy = 0.5) => {
    const box = await page.locator(selector).boundingBox()
    const content = await contentCorner()
    return { x: Math.round(content.x + box.x + box.width * dx), y: Math.round(content.y + box.y + box.height * dy), box }
  }
  const moveTo = async ({ x, y }) => {
    desktop.input('mousemove', x - 3, y - 2)
    await sleep(60)
    desktop.input('mousemove', x, y)
    await sleep(200)
  }
  const openOverlay = async () => {
    desktop.input('key', 'ctrl+shift+1')
    await overlay.locator('.bar').waitFor()
    await sleep(400)
  }
  const closeNote = async () => {
    await until('note focused', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#dock'))
      .webContents.executeJavaScript(`document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Note'`)).catch(() => false))
    desktop.input('key', 'Return')
    await sleep(300)
  }
  const label = () => overlay.locator('.part-label span[data-on]').first().textContent({ timeout: 3000 })

  await step('the overlay outlines the exact card and saves it with its css', async () => {
    await page.goto(`${origin}/feed.html`)
    await page.bringToFront()
    const before = await countOf()
    const place = await pointAt('#card', 0.6, 0.05)
    await moveTo(place)
    await openOverlay()
    await moveTo(place)
    shoot('overlay-card')
    assert.equal(await label(), 'Card')
    const outline = await overlay.locator('.part').boundingBox()
    const corner = await pointAt('#card', 0, 0)
    assert.ok(Math.abs(outline.x - corner.x) <= 1 && Math.abs(outline.y - corner.y) <= 1 && Math.abs(outline.width - corner.box.width) <= 1, JSON.stringify({ outline, corner }))
    desktop.input('click', 1)
    await closeNote()
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.title, item.url, item.source], ['component', 'Who to follow Noor Haddad Follow Pim de Wit Follow Bad <b>', `${origin}/feed.html`, 'Perch'])
    assert.deepEqual([item.width, item.height], [Math.round(corner.box.width), Math.round(corner.box.height)])
    const { width, rgba } = await pixelsOf(item.image)
    const colour = (x, y) => rgba.slice((Math.round(y) * width + Math.round(x)) * 4, (Math.round(y) * width + Math.round(x)) * 4 + 3)
    const button = await page.locator('#follow').boundingBox()
    assert.deepEqual([colour(2, 100), colour(button.x - corner.box.x + 8, button.y - corner.box.y + 16)], [[0x15, 0x18, 0x1b], [0xe7, 0xe9, 0xea]])
    for (const line of ['background: #15181b', 'border-radius: 16px', 'padding: 16px', 'gap: 16px']) assert.ok(item.component.css.includes(line), item.component.css.slice(0, 400))
    assert.ok(!/my password|onclick|<script/.test(item.component.html))
  })

  await step('hover answers come within a frame', async () => {
    await openOverlay()
    const { box, x, y } = await pointAt('#card', 0, 0)
    const times = await overlay.evaluate(async ({ from, width, height }) => {
      const taken = []
      const first = new Set()
      for (let index = 0; index < 120; index++) {
        const started = performance.now()
        const parts = await window.crumbs.capture.overlay.partsAt({ x: from.x + (index * 37) % width, y: from.y + (index * 23) % height }, 'part')
        taken.push(performance.now() - started)
        first.add(parts[0]?.id)
        if (!parts.some(({ id }) => id.startsWith('web:'))) throw new Error('Not from the page')
      }
      if (first.size < 4) throw new Error('The answers do not follow the pointer')
      return taken.sort((one, other) => one - other)
    }, { from: { x, y }, width: box.width, height: box.height })
    console.log(`    median ${times[60].toFixed(1)} ms, 95% ${times[114].toFixed(1)} ms, slowest ${times[119].toFixed(1)} ms`)
    assert.ok(times[114] < 33)
    desktop.input('key', 'Escape')
    await sleep(300)
  })

  await step('zoom and a moved window keep the outline on the button', async () => {
    const worker = browser.serviceWorkers()[0]
    const setZoom = (factor) => worker.evaluate(async (wanted) => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); await chrome.tabs.setZoom(tab.id, wanted) }, factor)
    await setZoom(1.25)
    const window = desktop.input('search', '--onlyvisible', '--name', 'Home on Perch').trim().split('\n').at(-1)
    desktop.input('windowmove', window, 60, 20)
    await sleep(700)
    const box = await page.evaluate(() => { const { x, y, width, height } = document.getElementById('tools').getBoundingClientRect(); return { x, y, width, height } })
    const content = await contentCorner(1.25)
    const wanted = { x: content.x + box.x * 1.25, y: content.y + box.y * 1.25, width: box.width * 1.25 }
    const place = { x: Math.round(wanted.x + 5), y: Math.round(wanted.y + 5) }
    await moveTo(place)
    await openOverlay()
    await moveTo(place)
    shoot('overlay-zoomed')
    assert.equal(await label(), 'Button')
    const outline = await overlay.locator('.part').boundingBox()
    assert.ok(Math.abs(outline.x - wanted.x) <= 1.5 && Math.abs(outline.y - wanted.y) <= 1.5 && Math.abs(outline.width - wanted.width) <= 1.5, JSON.stringify({ outline, wanted }))
    desktop.input('key', 'Escape')
    await sleep(300)
    await setZoom(1)
  })

  const pressMark = async (selector) => {
    const { box, x, y } = await pointAt(selector)
    await moveTo({ x, y })
    await sleep(300)
    shoot(`mark-${selector.slice(1)}`)
    const isLow = box.height < 80
    await moveTo({ x: Math.round(x + box.width / 2 - (isLow ? 11 : 25)), y: Math.round(y - box.height / 2 + (isLow ? 5 : 25)) })
    desktop.input('click', 1)
  }

  await step('one click saves the file of a video, then a note, and undo takes it back', async () => {
    await page.goto(`${origin}/media.html`)
    await page.evaluate(() => window.ready)
    await sleep(500)
    const before = await countOf()
    await pressMark('#file')
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.mime, item.sizeBytes, item.width, item.height, item.url], ['video', 'video/webm', (await stat(join(import.meta.dirname, 'site/clip.webm'))).size, 480, 270, `${origin}/media.html`])
    desktop.input('type', 'soft loop')
    await sleep(200)
    shoot('popover')
    desktop.input('key', 'Return')
    await until('note', async () => (await newest()).note === 'soft loop')
    await sleep(2500)
    await pressMark('#photo')
    const photo = await savedAfter(before + 1)
    assert.deepEqual([photo.type, photo.width, photo.height, photo.sizeBytes], ['image', 640, 400, (await stat(join(import.meta.dirname, 'site/photo.png'))).size])
    await sleep(300)
    desktop.input('key', 'ctrl+z')
    await until('taken back', async () => (await countOf()) === before + 1)
    await sleep(2500)
  })

  await checkOriginals({
    step, origin, library, site: media, pressMark, savedAfter, countOf, desktop, openOverlay, closeNote,
    async open(address) {
      await page.goto(address)
      await page.evaluate(() => window.ready)
    },
    until,
    incoming: () => readdir(join(userData, 'incoming')).catch(() => []),
    async stop() {
      const frame = page.frames().find((candidate) => candidate.url().includes('/panel.html'))
      const { x, y, width, height } = await frame.getByRole('button', { name: 'Stop' }).boundingBox()
      const corner = await contentCorner()
      await moveTo({ x: Math.round(corner.x + x + width / 2), y: Math.round(corner.y + y + height / 2) })
      await sleep(400)
      desktop.input('click', 1)
    },
    said: async () => {
      await sleep(400)
      const panel = page.frames().find((frame) => frame.url().includes('/panel.html'))
      return panel ? panel.locator('p[role]').first().textContent({ timeout: 500 }).catch(() => '') : ''
    },
    newestIs: async (id) => assert.equal((await newest()).id, id),
    dock: { stopRecording: () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#dock'))
      .webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Stop').click()`)) }
  })

  await step('a hostile page learns nothing from the mark and can not press it', async () => {
    await library.evaluate(async () => {
      const canvas = new OffscreenCanvas(60, 40)
      canvas.getContext('2d').fillRect(0, 0, 60, 40)
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
      const secret = await window.crumbs.save({ kind: 'image', bytes, isPrivate: true })
      const open = await window.crumbs.save({ kind: 'image', bytes })
      await window.crumbs.createBoard('Secret board', [secret.id])
      await window.crumbs.createBoard('Open board', [secret.id, open.id])
    })
    await page.goto(`${origin}/hostile.html`)
    await sleep(500)
    const before = await countOf()
    const places = async () => {
      const { box, x, y } = await pointAt('#photo')
      return { over: { x, y }, mark: { x: Math.round(x + box.width / 2 - 25), y: Math.round(y - box.height / 2 + 25) } }
    }
    const tricks = [
      { name: 'made invisible', shift: 0, play: "host().style.setProperty('opacity', '0', 'important')", undo: "host()?.style.removeProperty('opacity')" },
      { name: 'moved under the pointer', shift: 60, play: "host().style.setProperty('left', '-60px', 'important')", undo: "host()?.style.setProperty('left', '0', 'important')" }
    ]
    for (const { name, shift, play, undo } of tricks) {
      const { over, mark } = await places()
      await moveTo(over)
      await sleep(500)
      await page.evaluate(play)
      await moveTo({ x: mark.x - shift, y: mark.y })
      await sleep(500)
      desktop.input('click', 1)
      await sleep(700)
      await page.evaluate(undo)
      assert.equal(await countOf(), before, name)
      await moveTo({ x: over.x - 400, y: over.y })
      await sleep(700)
    }

    const { over, mark } = await places()
    await moveTo(over)
    await sleep(500)
    await moveTo(mark)
    await sleep(300)
    desktop.input('click', 1)
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.title, item.url], ['image', 'Hostile', `${origin}/hostile.html`])
    await sleep(500)
    desktop.input('type', 'my own words')
    await sleep(300)
    const attacked = await page.evaluate(() => window.attack())
    const panels = () => page.frames().filter((frame) => frame.url().includes('/panel.html'))
    const panel = await until('panel', async () => {
      for (const frame of panels()) if (await frame.locator('.board').count().catch(() => 0)) return frame
    }, 30)
    const { x, y } = await panel.locator('.board').boundingBox()
    const corner = await contentCorner()
    await moveTo({ x: Math.round(corner.x + x + 40), y: Math.round(corner.y + y + 14) })
    await sleep(400)
    shoot('hostile-panel')
    desktop.input('click', 1)
    await panel.getByText('Open board').waitFor()
    shoot('panel-boards')
    assert.deepEqual(await panel.locator('.board-row span').allTextContents(), ['Open board'])
    const learned = await page.evaluate(() => ({ seen: window.seen, html: document.documentElement.outerHTML.replace(/<script>[^]*?<\/script>/g, ''), active: document.activeElement?.outerHTML ?? '' }))
    assert.deepEqual([learned.seen.keys, learned.seen.messages, learned.seen.shadows], [[], 0, 0])
    assert.deepEqual([attacked.opened, attacked.shadowRoot, attacked.children], ['closed', 'null', 0])
    assert.doesNotMatch(JSON.stringify([learned, attacked]), /board|my own/i)
    for (const frame of panels()) if (frame !== panel) assert.equal(await frame.evaluate(() => document.body.innerText.trim()).catch(() => ''), '')
    await page.goto(`${origin}/media.html`)
    await until('the note survives leaving the page', async () => (await library.evaluate((id) => window.crumbs.get(id), item.id)).note === 'my own words')
    await page.evaluate(() => window.ready)
    await sleep(500)
  })

  await step('streamed videos are recorded once each, one after another and after a cancelled one', async () => {
    const freshPage = async () => {
      await page.reload()
      await page.evaluate(() => window.ready)
      await sleep(500)
    }
    const recordStream = async () => {
      await freshPage()
      const before = await countOf()
      await pressMark('#stream')
      await sleep(2500)
      shoot('recording')
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('html > [popover]')].every((mark) => getComputedStyle(mark).display === 'none')))
      const item = await savedAfter(before)
      shoot('recorded')
      assert.equal(item.type, 'video')
      assert.ok(item.durationMs > 3800 && item.durationMs < 5200, String(item.durationMs))
      assert.ok(Math.abs(item.width - 480) <= 2 && Math.abs(item.height - 270) <= 2)
      assert.equal(await page.evaluate(() => document.getElementById('stream').loop), true)
      assert.equal(await overlay.locator('.recorded-region').count(), 0)
      await sleep(6500)
    }
    await recordStream()
    await recordStream()
    await freshPage()
    const before = await countOf()
    await pressMark('#stream')
    await until('cancelled', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#dock'))
      .webContents.executeJavaScript(`(() => { const cancel = [...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Cancel'); cancel?.click(); return !!cancel })()`)).catch(() => false))
    await until('outline gone', async () => (await overlay.locator('.recorded-region').count()) === 0)
    await sleep(6500)
    assert.equal(await countOf(), before)
    await recordStream()
  })

  await step('a streamed video is saved as its original file when its page knows it', async () => {
    await page.reload()
    await page.evaluate(() => window.ready)
    await page.evaluate(() => {
      const variants = [
        { content_type: 'application/x-mpegURL', url: `${location.origin}/list.m3u8` },
        { bitrate: 256_000, content_type: 'video/webm', url: `${location.origin}/stream.webm?/1460323737035677698/` },
        { bitrate: 2_176_000, content_type: 'video/webm', url: `${location.origin}/clip.webm?/1460323737035677698/` },
        { bitrate: 9_000_000, content_type: 'video/webm', url: `${location.origin}/other.webm?/1999999999999999999/` }
      ]
      document.getElementById('stream').poster = '/poster.png?/1460323737035677698/'
      document.getElementById('stream').__reactFiber$test = { memoizedProps: { loop: true }, return: { memoizedProps: { media: { video_info: { variants } } } } }
    })
    await sleep(500)
    const before = await countOf()
    await pressMark('#stream')
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.mime, item.sizeBytes, item.url], ['video', 'video/webm', (await stat(join(import.meta.dirname, 'site/clip.webm'))).size, `${origin}/media.html`])
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-crumbs-looking]').length), 0)
    await sleep(6500)
  })

  await step('a protected video keeps its link, title and poster, and says so', async () => {
    const before = await countOf()
    await pressMark('#locked')
    const item = await savedAfter(before)
    await sleep(500)
    shoot('protected')
    assert.deepEqual([item.type, item.title, item.url, item.width], ['image', 'Clips on Lumen', `${origin}/media.html`, 960])
    await sleep(5500)
  })

  await step('the sound of a player is saved with its waveform', async () => {
    const before = await countOf()
    await pressMark('#sound')
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.mime, item.waveform.length], ['sound', 'audio/mpeg', 72])
    await sleep(5500)
  })

  await step('the song that plays in a page is offered and saved', async () => {
    const before = await countOf()
    await page.evaluate(() => window.playSong())
    await sleep(2500)
    await openOverlay()
    await overlay.getByRole('button', { name: 'Low Tide by Marlowe Kite' }).waitFor()
    desktop.input('key', 'd')
    await closeNote()
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.title, item.artist, item.url], ['music', 'Low Tide', 'Marlowe Kite', `${origin}/media.html`])
    await page.evaluate(() => window.stopSong())
  })

  await step('a long page is joined into one picture with its header once', async () => {
    await page.goto(`${origin}/long.html`)
    await page.evaluate(() => scrollTo(0, 700))
    const before = await countOf()
    const place = await pointAt('body', 0.5, 0.25)
    await moveTo(place)
    await openOverlay()
    await overlay.getByRole('button', { name: 'Scrolling page' }).waitFor()
    desktop.input('key', 's')
    await moveTo(place)
    await sleep(300)
    desktop.input('click', 1)
    await closeNote()
    const started = performance.now()
    const item = await savedAfter(before)
    console.log(`    joined ${Math.round(performance.now() - started)} ms after the note closed`)
    const { width, height, rgba } = await pixelsOf(item.image)
    assert.equal(height, 4060)
    const at = (y) => rgba.slice((y * width + 200) * 4, (y * width + 200) * 4 + 3)
    const near = (found, wanted) => found.every((value, channel) => Math.abs(value - wanted[channel]) <= 6)
    assert.ok(near(at(30), [255, 0, 0]), String(at(30)))
    for (let index = 0; index < 8; index++) for (const inside of [20, 250, 480]) assert.ok(near(at(60 + index * 500 + inside), [index * 30, 40, 255 - index * 30]), `${index} ${inside} ${at(60 + index * 500 + inside)}`)
    assert.deepEqual([item.title, item.url, await page.evaluate(() => scrollY)], ['A long read', `${origin}/long.html`, 700])
  })

  await step('the overlay saves the file of a picture and a video, the words of a text, and the exact address of an area', async () => {
    const take = async (selector, key, across = 0.4) => {
      const before = await countOf()
      const place = await pointAt(selector, across, 0.5)
      await moveTo(place)
      await openOverlay()
      if (key) desktop.input('key', key)
      await moveTo({ x: place.x + 1, y: place.y })
      desktop.input('click', 1)
      await closeNote()
      return savedAfter(before)
    }
    await page.goto(`${origin}/media.html?from=overlay`)
    await page.evaluate(() => window.ready)
    const photo = await take('#photo')
    assert.deepEqual([photo.type, photo.width, photo.sizeBytes, photo.url], ['image', 640, (await stat(join(import.meta.dirname, 'site/photo.png'))).size, `${origin}/media.html?from=overlay`])
    const video = await take('#file')
    assert.deepEqual([video.type, video.sizeBytes], ['video', (await stat(join(import.meta.dirname, 'site/clip.webm'))).size])
    const locked = await take('#locked')
    assert.deepEqual([locked.type, locked.title, locked.width], ['image', 'Clips on Lumen', 960])

    const saved = await countOf()
    await openOverlay()
    for (const left of [saved - 1, saved - 2, saved - 3]) {
      desktop.input('key', 'z')
      await until('one item taken back', async () => (await countOf()) === left)
      await sleep(300)
    }
    desktop.input('key', 'Escape')
    await sleep(300)

    const before = await countOf()
    await openOverlay()
    const from = await pointAt('#photo', 0.1, 0.1)
    desktop.input('mousemove', from.x, from.y, 'mousedown', 1)
    await sleep(100)
    desktop.input('mousemove', from.x + 40, from.y + 30)
    await sleep(100)
    desktop.input('mousemove', from.x + 90, from.y + 60, 'mouseup', 1)
    await closeNote()
    const area = await savedAfter(before)
    assert.deepEqual([area.type, area.width, area.height, area.url, area.source], ['image', 90, 60, `${origin}/media.html?from=overlay`, 'Lumen'])

    await page.goto(`${origin}/feed.html`)
    const words = await take('#title', 't', 0.15)
    assert.deepEqual([words.type, words.note, words.url], ['note', 'Who to follow', `${origin}/feed.html`])
  })

  await step('the toolbar button saves the page and starts recording an area', async () => {
    await page.goto(`${origin}/long.html`)
    await page.bringToFront()
    const before = await countOf()
    await browser.serviceWorkers()[0].evaluate(() => chrome.action.openPopup())
    await sleep(900)
    shoot('popup')
    desktop.input('key', 'Tab')
    desktop.input('key', 'Return')
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.height, item.url], ['image', 4060, `${origin}/long.html`])
    desktop.input('key', 'Escape')
    const popup = await browser.newPage()
    await popup.goto(`${EXTENSION}/popup.html`)
    await popup.getByRole('menuitem', { name: 'Record an area' }).click()
    await overlay.locator('.overlay[data-mode="video"]').waitFor()
    await sleep(300)
    desktop.input('key', 'Escape')
    await sleep(300)
    if (!popup.isClosed()) await popup.close()
  })

  let agent
  await step('an agent finds, looks and is refused when access is off', async () => {
    const settings = (agentAccess) => library.evaluate((access) => window.crumbs.updateSettings({ agentAccess: access }), agentAccess)
    await settings('read')
    const connection = await library.evaluate(() => window.crumbs.agentConnection())
    const { command } = JSON.parse(connection.config).mcpServers.crumbs
    agent = spawn(command, [], { env: desktop.env, stdio: ['pipe', 'pipe', 'inherit'] })
    const answers = new Map()
    createInterface({ input: agent.stdout }).on('line', (line) => { const message = JSON.parse(line); if (message.id) answers.set(message.id, message) })
    let count = 0
    const ask = async (method, params) => {
      const id = ++count
      agent.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      return until(method, () => answers.get(id))
    }
    const hello = await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } })
    assert.equal(hello.result.serverInfo.name, 'crumbs')
    const [card] = (await items({ type: 'component' })).items
    const found = JSON.parse((await ask('tools/call', { name: 'find', arguments: { type: 'component' } })).result.content[0].text)
    assert.deepEqual(found.items.map(({ id }) => id), [card.id])
    const looked = await ask('tools/call', { name: 'get', arguments: { id: card.id } })
    assert.equal(looked.result.content[0].type, 'image')
    await library.evaluate((id) => window.crumbs.update(id, { isPrivate: true }), card.id)
    assert.equal((await ask('tools/call', { name: 'get', arguments: { id: card.id } })).result.isError, true)
    await settings('off')
    assert.match((await ask('tools/call', { name: 'find', arguments: {} })).error.message, /off/)
  })

  if (process.env.CRUMBS_WITH_CLAUDE) await step('Claude Code reaches the server with settings of its own', async () => {
    await library.evaluate(() => window.crumbs.updateSettings({ agentAccess: 'read' }))
    const { claudeCommand } = await library.evaluate(() => window.crumbs.agentConnection())
    const home = await mkdtemp(join(tmpdir(), 'crumbs-claude-'))
    const own = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude') }
    execFileSync('sh', ['-c', claudeCommand], { env: own, cwd: home })
    const listed = execFileSync('claude', ['mcp', 'list'], { env: own, cwd: home, timeout: 60_000 }).toString()
    console.log(listed.trim().replace(/^/gm, '    '))
    assert.match(listed, /crumbs.*(Connected|✓|✔)/)
    await rm(home, { recursive: true, force: true })
  })

  await step('turned off means the host is gone, and turned on connects again', async () => {
    const hosts = () => { try { return execFileSync('pgrep', ['-f', `${userData}/bridge/host.cjs`]).toString().trim().split('\n').length } catch { return 0 } }
    assert.equal(hosts(), 1)
    await library.evaluate(() => window.crumbs.setExtensionOn(false))
    await until('no host', () => hosts() === 0)
    await sleep(2500)
    assert.equal(hosts(), 0)
    await library.evaluate(() => window.crumbs.setExtensionOn(true))
    const other = await browser.newPage()
    await until('connected again', async () => (await status()).connected.length)
    await other.close()
  })

  await step('when Crumbs is closed the extension says so and opens it', async () => {
    await app.close()
    agent.stdin.end()
    const popup = await browser.newPage()
    await popup.goto(`${EXTENSION}/popup.html`)
    await popup.getByText('Crumbs is not open.').waitFor()
    shoot('closed')
    await popup.getByRole('button', { name: 'Open Crumbs' }).click()
    await popup.getByRole('menuitem', { name: 'Save this page' }).waitFor({ timeout: 30_000 })
    assert.ok(await reopened())
  })

  assert.deepEqual(errors, [])
  console.log('All extension checks passed')
} catch (error) {
  shoot('failure')
  throw error
} finally {
  await browser?.close().catch(() => {})
  await app?.close().catch(() => {})
  const left = await reopened()
  if (left) process.kill(left)
  await sleep(500)
  site.close()
  await media.close()
  await desktop.close()
  await rm(userData, { recursive: true, force: true })
}
