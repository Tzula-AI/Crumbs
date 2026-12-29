import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright'
import { Marionette } from './marionette.mjs'
import { openMediaSite } from './media-site.mjs'
import { checkOriginals } from './originals.mjs'
import { openPrivateDesktop } from './private-desktop.mjs'

const ADDON = 'crumbs@tzula.ai'
const root = join(import.meta.dirname, '..')
const shots = join(import.meta.dirname, 'shots')
const types = { '.html': 'text/html', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.png': 'image/png' }
const program = [process.env.CRUMBS_TEST_FIREFOX, '/usr/bin/firefox', '/usr/bin/firefox-esr'].find((path) => path && existsSync(path))
if (process.platform !== 'linux') throw new Error('This check runs on Linux.')
if (!program) throw new Error('This check needs Firefox.')
await mkdir(shots, { recursive: true })

const media = await openMediaSite()
const site = createServer(async (request, response) => {
  if (await media.answer(request, response)) return
  const path = normalize(new URL(request.url, 'http://localhost').pathname)
  const file = path === '/feed.html' ? join(root, 'test/extension/feed.html') : join(import.meta.dirname, 'site', path)
  const found = await stat(file).catch(() => null)
  if (!found?.isFile()) return response.writeHead(404).end()
  const strict = { 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'sha256-none'; style-src-attr 'unsafe-inline'; frame-src 'self'", 'Cross-Origin-Embedder-Policy': 'require-corp' }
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
const freePort = async () => {
  const server = createServer()
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  await new Promise((done) => server.close(done))
  return port
}

const desktop = await openPrivateDesktop()
const home = dirname(desktop.env.XDG_CONFIG_HOME)
const profile = join(home, 'firefox-profile')
const userData = await mkdtemp(join(tmpdir(), 'crumbs-fx-'))
const env = { ...desktop.env, HOME: home, CRUMBS_USER_DATA: userData, MOZ_ENABLE_WAYLAND: '0', GTK_USE_PORTAL: '0' }
const shoot = (name) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-video_size', '1440x900', '-i', env.DISPLAY, '-frames:v', '1', join(shots, `firefox-${name}.png`)], { env })
const manifestFile = join(home, '.mozilla/native-messaging-hosts/ai.tzula.crumbs.json')
await mkdir(profile)
await mkdir(join(env.XDG_CONFIG_HOME, 'mozilla/firefox'), { recursive: true })
await writeFile(join(env.XDG_CONFIG_HOME, 'mozilla/firefox/profiles.ini'), `[Profile0]\nName=test\nIsRelative=0\nPath=${profile}\n`)

let app, library, overlay, firefox, driver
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
async function launchFirefox() {
  const port = await freePort()
  const settings = {
    'marionette.port': port, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false, 'datareporting.policy.dataSubmissionEnabled': false, 'browser.startup.page': 0,
    'app.update.enabled': false, 'browser.startup.homepage_override.mstone': 'ignore', 'media.autoplay.default': 0, 'toolkit.telemetry.reportingpolicy.firstRun': false,
    'browser.contentblocking.introCount': 20, 'extensions.getAddons.cache.enabled': false, 'app.normandy.enabled': false, 'sidebar.revamp': false, ...(process.env.CRUMBS_FIREFOX_RFP ? { 'privacy.resistFingerprinting': true } : {})
  }
  await writeFile(join(profile, 'user.js'), Object.entries(settings).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)})`).join(';\n') + ';\n')
  firefox = spawn(program, ['--no-remote', '--profile', profile, '--marionette', '--remote-allow-system-access', 'about:blank'], { env, stdio: 'ignore' })
  driver = await Marionette.open(port)
  await driver.inBrowser(() => { window.moveTo(100, 40); window.resizeTo(1160, 820) })
}
const installFile = async (path) => {
  await driver.ask('Marionette:SetContext', { value: 'chrome' })
  await driver.ask('Addon:Install', { path, temporary: true })
}
const status = () => library.evaluate(() => window.crumbs.extensionStatus())
const connected = () => until('connected', async () => { const now = await status(); return now.connected.length > 0 && now.connected[0] }, 300)
const items = (query = {}) => library.evaluate((wanted) => window.crumbs.query(wanted), query)
const countOf = async () => (await items()).total
const savedAfter = (before) => until('saved', async () => {
  const { items: [item], total } = await items({ limit: 1 })
  return total > before && item
}, 300)
const hosts = () => { try { return execFileSync('pgrep', ['-f', `${userData}/bridge/host.cjs`]).toString().trim().split('\n').length } catch { return 0 } }
const contentCorner = () => driver.inBrowser(() => {
  const { x, y } = gBrowser.selectedBrowser.getBoundingClientRect()
  return { x: window.mozInnerScreenX + x, y: window.mozInnerScreenY + y }
})
const placeOf = async (selector) => {
  const inside = await driver.inPage((wanted) => {
    const { x, y, width, height } = document.querySelector(wanted).getBoundingClientRect()
    return { x, y, width, height }
  }, selector)
  const corner = await contentCorner()
  return { ...inside, x: corner.x + inside.x, y: corner.y + inside.y }
}
const moveTo = async (x, y) => {
  desktop.input('mousemove', Math.round(x) - 3, Math.round(y) - 2)
  await sleep(60)
  desktop.input('mousemove', Math.round(x), Math.round(y))
  await sleep(200)
}
const click = async (x, y) => {
  await moveTo(x, y)
  desktop.input('click', 1)
}

try {
  await launchApp()
  let file
  await step('turning the extension on finds Firefox and gives its file', async () => {
    const { browsersFound, paths } = await library.evaluate(() => window.crumbs.setExtensionOn(true))
    file = paths.firefox
    assert.deepEqual(browsersFound, [{ name: 'Firefox', kind: 'firefox', address: 'about:debugging#/runtime/this-firefox', isLasting: false, isClosedOff: false }])
    assert.deepEqual(JSON.parse(await readFile(manifestFile, 'utf8')).allowed_extensions, [ADDON])
  })

  await launchFirefox()
  await step('the file installs in Firefox and connects through its host', async () => {
    await installFile(file)
    assert.deepEqual(await connected(), { browser: 'Firefox', canReadPages: false })
    assert.equal(hosts(), 1)
  })

  const popup = async () => {
    const address = await driver.inBrowser((id) => `moz-extension://${WebExtensionPolicy.getByID(id).mozExtensionHostname}/popup.html`, ADDON)
    await driver.goTo(address)
  }
  const pressItem = async (name) => {
    await until(name, () => driver.inPage((wanted) => {
      const button = [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === wanted)
      if (button) button.id = 'wanted'
      return !!button
    }, name))
    const { x, y, width, height } = await placeOf('#wanted')
    await click(x + width / 2, y + height / 2)
  }

  await step('access to pages is asked in the popup and given in the browser', async () => {
    await popup()
    await pressItem('Show Crumbs on pages')
    const allow = await until('the question from Firefox', () => driver.inBrowser(() => {
      const button = document.querySelector('#notification-popup popupnotification')?.button
      if (!button || document.getElementById('notification-popup').state !== 'open') return null
      const { left, top, width, height } = button.getBoundingClientRect()
      return { x: button.screenX + width / 2, y: button.screenY + height / 2 }
    }))
    await sleep(800)
    shoot('permission')
    await click(allow.x, allow.y)
    await until('allowed', async () => (await status()).connected[0]?.canReadPages)
  })

  const pressMark = async (selector) => {
    const { x, y, width, height } = await placeOf(selector)
    await moveTo(x + width / 2, y + height / 2)
    await sleep(500)
    shoot(`mark-${selector.slice(1)}`)
    const isLow = height < 80
    await moveTo(x + width - (isLow ? 11 : 25), y + (isLow ? 5 : 25))
    await sleep(400)
    desktop.input('click', 1)
  }
  const openOverlay = async () => {
    desktop.input('key', 'ctrl+shift+1')
    await overlay.locator('.bar').waitFor()
    await sleep(500)
  }
  const closeNote = async () => {
    await until('note focused', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#dock'))
      .webContents.executeJavaScript(`document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Note'`)).catch(() => false))
    desktop.input('key', 'Return')
    await sleep(300)
  }
  const sizeOf = async (name) => (await stat(join(import.meta.dirname, 'site', name))).size

  await step('one click on a page saves the picture as its full file, with a note, and undo takes it back', async () => {
    await driver.goTo(`${origin}/media.html`)
    await driver.inPage(() => window.ready.then(() => null))
    await sleep(500)
    const before = await countOf()
    await pressMark('#photo')
    const photo = await savedAfter(before)
    assert.deepEqual([photo.type, photo.width, photo.height, photo.sizeBytes, photo.url], ['image', 640, 400, await sizeOf('photo.png'), `${origin}/media.html`])
    await sleep(400)
    desktop.input('type', 'from firefox')
    await sleep(300)
    shoot('panel')
    desktop.input('key', 'Return')
    await until('note', async () => (await items({ limit: 1 })).items[0].note === 'from firefox')
    await sleep(2500)
    await pressMark('#file')
    const video = await savedAfter(before + 1)
    assert.deepEqual([video.type, video.sizeBytes], ['video', await sizeOf('clip.webm')])
    await sleep(400)
    desktop.input('key', 'ctrl+z')
    await until('taken back', async () => (await countOf()) === before + 1)
    await sleep(2500)
  })

  await checkOriginals({
    step, origin, library, site: media, pressMark, savedAfter, countOf, desktop, openOverlay, closeNote,
    async open(address) {
      await driver.goTo(address)
      await driver.inPage(() => Promise.resolve(window.ready).then(() => null))
    },
    newestIs: async (id) => assert.equal((await items({ limit: 1 })).items[0].id, id),
    dock: { stopRecording: () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#dock'))
      .webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Stop').click()`)) }
  })

  await step('the overlay outlines the exact card under the pointer and saves it with its css', async () => {
    await driver.goTo(`${origin}/feed.html`)
    await sleep(500)
    const before = await countOf()
    const card = await placeOf('#card')
    const place = [card.x + card.width * 0.6, card.y + card.height * 0.05]
    await moveTo(...place)
    await openOverlay()
    await moveTo(...place)
    shoot('overlay-card')
    assert.equal(await overlay.locator('.part-label span[data-on]').first().textContent({ timeout: 3000 }), 'Card')
    const outline = await overlay.locator('.part').boundingBox()
    assert.ok(Math.abs(outline.x - card.x) <= 1 && Math.abs(outline.y - card.y) <= 1 && Math.abs(outline.width - card.width) <= 1, JSON.stringify({ outline, card }))
    desktop.input('click', 1)
    await closeNote()
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.url, item.source], ['component', `${origin}/feed.html`, 'Perch'])
    assert.ok(item.component.css.includes('background: #15181b'), item.component.css)
    assert.ok(!/my password|onclick|<script/.test(item.component.html))
  })

  const pictureOf = async (selector) => {
    await driver.ask('Marionette:SetContext', { value: 'content' })
    const { value } = await driver.ask('WebDriver:FindElement', { using: 'css selector', value: selector })
    return (await driver.ask('WebDriver:TakeScreenshot', { id: Object.values(value)[0], full: false })).value
  }
  await step('the saved html and css draw the same card again', async () => {
    const hide = () => { document.querySelectorAll('input, a').forEach((element) => element.style.setProperty('display', 'none')) }
    await driver.inPage(hide)
    const wanted = await pictureOf('#card')
    const { items: [{ component }] } = await items({ type: 'component' })
    const copy = join(home, 'copy.html')
    await writeFile(copy, `<!doctype html><meta charset="utf-8"><style>${component.css}</style><body style="margin:0;background:#0d0f12">${component.html}`)
    await driver.goTo(`file://${copy}`)
    await driver.inPage(hide)
    assert.equal(await pictureOf('.card'), wanted)
  })

  await step('hover answers come within a frame', async () => {
    await driver.goTo(`${origin}/feed.html`)
    await sleep(500)
    const card = await placeOf('#card')
    await openOverlay()
    const times = await overlay.evaluate(async ({ x, y, width, height }) => {
      const taken = []
      for (let index = 0; index < 120; index++) {
        const started = performance.now()
        const parts = await window.crumbs.capture.overlay.partsAt({ x: x + (index * 37) % width, y: y + (index * 23) % height }, 'part')
        taken.push(performance.now() - started)
        if (!parts.some(({ id }) => id.startsWith('web:'))) throw new Error('Not from the page')
      }
      return taken.sort((one, other) => one - other)
    }, card)
    console.log(`    median ${times[60].toFixed(1)} ms, 95% ${times[114].toFixed(1)} ms, slowest ${times[119].toFixed(1)} ms`)
    assert.ok(times[114] < 33)
    desktop.input('key', 'Escape')
    await sleep(300)
  })

  await step('zoom and a moved window keep the outline on the button', async () => {
    await driver.inBrowser(() => { ZoomManager.zoom = 1.25; window.moveTo(60, 20) })
    await sleep(800)
    const wanted = await contentCorner()
    const inside = await driver.inPage(() => { const { x, y, width } = document.getElementById('tools').getBoundingClientRect(); return { x, y, width } })
    const tools = { x: wanted.x + inside.x * 1.25, y: wanted.y + inside.y * 1.25, width: inside.width * 1.25 }
    await moveTo(tools.x + 5, tools.y + 5)
    await openOverlay()
    await moveTo(tools.x + 5, tools.y + 5)
    shoot('overlay-zoomed')
    assert.equal(await overlay.locator('.part-label span[data-on]').first().textContent({ timeout: 3000 }), 'Button')
    const outline = await overlay.locator('.part').boundingBox()
    assert.ok(Math.abs(outline.x - tools.x) <= 1.5 && Math.abs(outline.y - tools.y) <= 1.5 && Math.abs(outline.width - tools.width) <= 1.5, JSON.stringify({ outline, tools }))
    desktop.input('key', 'Escape')
    await driver.inBrowser(() => { ZoomManager.zoom = 1; window.moveTo(100, 40) })
    await sleep(500)
  })

  await step('the overlay saves the file of a picture, and a long page as one picture', async () => {
    await driver.goTo(`${origin}/media.html`)
    await driver.inPage(() => window.ready.then(() => null))
    await sleep(500)
    const before = await countOf()
    const { x, y, width, height } = await placeOf('#photo')
    const place = [x + width * 0.4, y + height / 2]
    await moveTo(...place)
    await openOverlay()
    await moveTo(...place)
    desktop.input('click', 1)
    await closeNote()
    const photo = await savedAfter(before)
    assert.deepEqual([photo.type, photo.width, photo.sizeBytes], ['image', 640, await sizeOf('photo.png')])

    await driver.goTo(`${origin}/long.html`)
    await driver.inPage(() => { scrollTo(0, 700); return null })
    await sleep(500)
    await moveTo(...place)
    await openOverlay()
    await overlay.getByRole('button', { name: 'Scrolling page' }).waitFor()
    desktop.input('key', 's')
    await moveTo(...place)
    await sleep(300)
    desktop.input('click', 1)
    await closeNote()
    const long = await savedAfter(before + 1)
    assert.deepEqual([long.height, long.title, long.url, await driver.inPage(() => scrollY)], [4060, 'A long read', `${origin}/long.html`, 700])
  })

  await step('a streamed video is recorded once as it plays', async () => {
    await driver.goTo(`${origin}/media.html`)
    await driver.inPage(() => window.ready.then(() => null))
    await sleep(500)
    const before = await countOf()
    await pressMark('#stream')
    const stream = await savedAfter(before)
    assert.equal(stream.type, 'video')
    assert.ok(stream.durationMs > 3800 && stream.durationMs < 5500, String(stream.durationMs))
    await sleep(6500)
  })

  await step('a hostile page with strict rules can not press the button, cover it or read the panel', async () => {
    await driver.goTo(`${origin}/hostile.html`)
    await sleep(800)
    const before = await countOf()
    const photo = await placeOf('#photo')
    const over = [photo.x + photo.width / 2, photo.y + photo.height / 2]
    const mark = [photo.x + photo.width - 25, photo.y + 25]
    const tricks = [
      { name: 'made invisible', play: `() => host().style.setProperty('opacity', '0', 'important')`, undo: `() => host()?.style.setProperty('opacity', '1', 'important')`, shift: 0 },
      { name: 'moved under the pointer', play: `() => host().style.setProperty('left', '-60px', 'important')`, undo: `() => host()?.style.setProperty('left', '0', 'important')`, shift: 60 },
      { name: 'covered by something that lets clicks through', shift: 0, undo: `() => document.getElementById('lid')?.remove()`,
        play: `() => { const lid = document.createElement('div'); lid.id = 'lid'; lid.popover = 'manual'; lid.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;margin:0;background:#fff;pointer-events:none'; document.body.append(lid); lid.showPopover() }` }
    ]
    for (const { name, play, undo, shift } of tricks) {
      await moveTo(...over)
      await sleep(500)
      await driver.inPage(play)
      await moveTo(mark[0] - shift, mark[1])
      await sleep(500)
      desktop.input('click', 1)
      await sleep(700)
      await driver.inPage(undo)
      assert.equal(await countOf(), before, name)
      await moveTo(over[0] - 400, over[1])
      await sleep(900)
    }
    await moveTo(...over)
    await sleep(600)
    shoot('hostile-mark')
    await moveTo(...mark)
    await sleep(400)
    desktop.input('click', 1)
    const item = await savedAfter(before)
    assert.deepEqual([item.type, item.title], ['image', 'Hostile'])
    await sleep(500)
    desktop.input('type', 'my own words')
    await sleep(300)
    shoot('hostile-panel')
    const attacked = await driver.inPage('() => window.attack()')
    const learned = await driver.inPage(() => ({ seen: window.seen, html: document.documentElement.outerHTML.replace(/<script>[^]*?<\/script>/g, '') }))
    assert.deepEqual([learned.seen.keys, learned.seen.messages, learned.seen.shadows], [[], 0, 0])
    assert.deepEqual([attacked.opened, attacked.shadowRoot, attacked.children, attacked.address], ['closed', 'null', 0, ''])
    assert.doesNotMatch(JSON.stringify([learned, attacked]), /my own|moz-extension/i)
    await driver.goTo('about:blank')
    await until('the note survives leaving the page', async () => (await library.evaluate((id) => window.crumbs.get(id), item.id)).note === 'my own words')
  })

  await step('the extension stays connected while nothing happens', async () => {
    const [before] = [execFileSync('pgrep', ['-f', `${userData}/bridge/host.cjs`]).toString()]
    await sleep(45_000)
    assert.equal(execFileSync('pgrep', ['-f', `${userData}/bridge/host.cjs`]).toString(), before)
    assert.equal((await status()).connected.length, 1)
  })

  await step('Firefox connects again after Crumbs restarts', async () => {
    await app.close()
    await popup()
    await until('the popup to say it', () => driver.inPage(() => document.body.innerText.includes('Crumbs is not open.')))
    shoot('closed')
    await launchApp()
    assert.deepEqual(await connected(), { browser: 'Firefox', canReadPages: true })
  })

  await step('turned off means refused: no host, no way in, and on again connects', async () => {
    await library.evaluate(() => window.crumbs.setExtensionOn(false))
    await until('no host', () => hosts() === 0)
    assert.equal(existsSync(manifestFile), false)
    await popup()
    await until('the popup to say it', () => driver.inPage(() => document.body.innerText.includes('turn on the browser extension')))
    await sleep(2500)
    assert.deepEqual([hosts(), (await status()).connected.length], [0, 0])
    const socket = connect(join(userData, 'bridge/app.sock'))
    const said = await new Promise((done, fail) => {
      const body = Buffer.from(JSON.stringify({ id: 1, ask: 'hello', with: { role: 'extension', browser: 'Firefox', canReadPages: true } }))
      const length = Buffer.alloc(4)
      length.writeUInt32LE(body.length)
      socket.on('data', (bytes) => done(bytes.toString('utf8', 4)))
      socket.on('error', fail)
      socket.write(Buffer.concat([length, body]))
    })
    assert.match(said, /turned off/)
    await library.evaluate(() => window.crumbs.setExtensionOn(true))
    await popup()
    await connected()
  })

  await step('a restart of Firefox drops the extension, as the steps say', async () => {
    const closed = new Promise((done) => firefox.once('exit', done))
    await driver.ask('Marionette:Quit', { flags: ['eForceQuit'] }).catch(() => {})
    await closed
    await until('gone', async () => !(await status()).connected.length)
    await launchFirefox()
    await sleep(3000)
    assert.equal(await driver.inBrowser((id) => WebExtensionPolicy.getByID(id) === null, ADDON), true)
    assert.equal((await status()).connected.length, 0)
  })

  assert.deepEqual(errors, [])
  console.log('All Firefox checks passed')
} catch (error) {
  shoot('failure')
  console.log(await driver?.inBrowser(() => Services.console.getMessageArray().map(String).filter((line) => /moz-extension|crumbs/i.test(line)).slice(-15).join('\n')).catch(String))
  throw error
} finally {
  if (process.env.KEEP) await sleep(Number(process.env.KEEP))
  firefox?.kill()
  await app?.close().catch(() => {})
  await sleep(500)
  site.close()
  await media.close()
  await desktop.close()
  await rm(userData, { recursive: true, force: true })
}
