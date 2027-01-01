import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright'

if (process.platform !== 'darwin') throw new Error('This check runs on a Mac.')
const shots = join(import.meta.dirname, 'shots')
await mkdir(shots, { recursive: true })
const place = await mkdtemp(join(tmpdir(), 'crumbs-mac-'))
const tool = join(place, 'input')
execFileSync('swiftc', ['-O', join(import.meta.dirname, 'mac-input.swift'), '-o', tool])
const system = (...args) => execFileSync(tool, args.map(String), { encoding: 'utf8' }).trim()
const openWith = (...args) => execFileSync('open', args, { timeout: 30_000 })
const shoot = (name, ...options) => {
  try { execFileSync('screencapture', ['-x', ...options, join(shots, `mac-${name}.png`)]) } catch (error) { console.log(`    no picture of ${name}: ${error.message}`) }
}
const STEP_LIMIT_MS = 120_000
let waitedFor = ''
const until = async (what, check) => {
  waitedFor = what
  for (let tries = 0; tries < 150; tries++) {
    const found = await check()
    if (found) return found
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}

const launch = (timeout) => _electron.launch({ executablePath: process.env.CRUMBS_APP, timeout, env: { ...process.env, CRUMBS_USER_DATA: join(place, 'data') } })
const app = await launch(30_000).catch(() => {
  shoot('did-not-start')
  console.log('    the test tool did not attach, starting again')
  return launch(60_000)
})
let failures = 0
const step = async (name, run) => {
  const ended = new AbortController()
  const tooLong = async () => {
    await sleep(STEP_LIMIT_MS, undefined, { signal: ended.signal })
    shoot('stuck')
    try { execFileSync('sample', [String(app.process().pid), '2', '-file', join(shots, 'mac-stuck.txt')], { stdio: 'ignore', timeout: 30_000 }) } catch (error) { console.log(`    no sample: ${error.message}`) }
    throw new Error(`stuck, last waited for: ${waitedFor}`)
  }
  try { console.log(`ok  ${name}`, (await Promise.race([run(), tooLong()])) ?? '') } catch (error) { failures++; console.log(`BAD ${name}: ${error.message}`) } finally { ended.abort() }
}

try {
  const page = (part) => until(`${part} window`, () => app.windows().find((window) => window.url().includes(part)))
  const [library, button] = [await page('library.html'), await page('#button')]
  await library.evaluate(() => window.crumbs.updateSettings({ showButton: true }))
  const boundsOf = (part) => app.evaluate(({ BrowserWindow }, wanted) => {
    const window = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes(wanted))
    return window.isVisible() ? window.getBounds() : null
  }, part)
  const orb = await until('floating button', () => boundsOf('#button'))
  const libraryBounds = await until('library', () => boundsOf('library.html'))
  const crumbsPid = await app.evaluate(() => process.pid)
  console.log('macOS', execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(), 'screen permission', await library.evaluate(() => window.crumbs.screenPermission()))

  await step('the floating button uses the glass this macOS has', async () => {
    const [major] = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).split('.').map(Number)
    const look = await button.evaluate(() => document.documentElement.dataset.look ?? 'drawn')
    assert.equal(look, major >= 26 ? 'glass' : 'drawn')
    return look
  })

  await sleep(1500)
  shoot('launch')

  await step('the tutorial saves its picture with the real pointer', async () => {
    await library.getByRole('button', { name: 'Continue' }).click()
    await library.getByRole('button', { name: 'Set up later' }).click()
    const picture = library.locator('img[data-practice]')
    await picture.waitFor()
    await sleep(800)
    const box = await picture.boundingBox()
    const content = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes('library.html')).getContentBounds())
    const middle = [content.x + box.x + box.width / 2, content.y + box.y + box.height / 2]
    system('click', orb.x + orb.width / 2, orb.y + orb.height / 2)
    const overlay = await page('#overlay')
    await overlay.locator('.bar').waitFor()
    system('move', ...middle)
    const outline = overlay.locator('.part')
    const outlined = await until('the picture outlined', async () => {
      const part = await outline.boundingBox().catch(() => null)
      return part && Math.abs(part.width - box.width) <= 4 && part
    }).catch(async () => { throw new Error(`outlined ${JSON.stringify(await outline.boundingBox().catch(() => null))} instead of ${JSON.stringify(box)}`) })
    shoot('overlay')
    system('click', ...middle)
    const dock = await page('#dock')
    await dock.getByRole('textbox', { name: 'Note' }).waitFor()
    await sleep(400)
    shoot('note')
    await dock.keyboard.press('Enter')
    await library.getByRole('heading', { name: 'Saved' }).waitFor()
    const { items: [saved] } = await library.evaluate(() => window.crumbs.query({ limit: 1 }))
    assert.ok(Math.abs(saved.width - outlined.width * await library.evaluate(() => devicePixelRatio)) <= 4, `${saved.width}x${saved.height}`)
    await sleep(1500)
    shoot('saved')
    return `${saved.width}x${saved.height} ${saved.title}`
  })

  await step('the real pointer is a cross from the start until the overlay closes', async () => {
    const overlay = await page('#overlay')
    const { x, y } = libraryBounds
    const pointer = (wanted, when) => until(when, () => system('cursor') === wanted).catch((error) => { throw new Error(`${error.message}; the pointer was ${system('cursor')}`) })
    const before = (await library.evaluate(() => window.crumbs.query({}))).total
    await until('the note gone', async () => !(await boundsOf('#overlay')))
    system('move', x + 300, y + 200)
    await pointer('arrow', 'an arrow before')
    await button.evaluate(() => window.crumbs.capture.open())
    await overlay.locator('.bar').waitFor()
    await pointer('cross', 'a cross without moving')
    system('drag', x + 320, y + 220, x + 500, y + 360)
    await overlay.locator('.dragged').waitFor()
    await pointer('cross', 'a cross while dragging')
    shoot('cross', '-C')
    await overlay.keyboard.press('Escape')
    await until('the overlay closed', async () => !(await boundsOf('#overlay')))
    system('release', x + 500, y + 360)
    system('move', x + 300, y + 200)
    await pointer('arrow', 'an arrow after')
    assert.equal((await library.evaluate(() => window.crumbs.query({}))).total, before)
  })

  await step('screenshots taken with the keys of the Mac arrive by themselves', async () => {
    const desktop = join(homedir(), 'Desktop')
    const newest = async () => (await library.evaluate(() => window.crumbs.query({ limit: 1 }))).items[0]
    const status = () => library.evaluate(() => window.crumbs.screenshotStatus())
    const arrives = async (what, take, isIt = () => true) => {
      const before = (await newest()).id
      await library.evaluate((words) => { document.querySelector('h1').textContent = words }, what)
      await sleep(300)
      await take()
      const taken = performance.now()
      const item = await until(what, async () => { const found = await newest(); return found.id !== before && isIt(found) && found }).catch(async (error) => { throw new Error(`${error.message}; the Desktop has ${(await readdir(desktop)).join(', ')}`) })
      return `${what}: ${item.type} "${item.title}" ${item.width}x${item.height} after ${Math.round(performance.now() - taken)} ms`
    }
    execFileSync('defaults', ['write', 'com.apple.screencapture', 'show-thumbnail', '-bool', 'false'])
    await library.evaluate(() => window.crumbs.updateSettings({ addsScreenshots: true }))
    await sleep(1500)
    shoot('desktop-permission')
    const found = await until('the Desktop opened', async () => { const now = await status(); return now.state !== 'looking' && now })
    assert.deepEqual([found.state, found.folder], ['ready', desktop])
    const results = []
    results.push(await arrives('screencapture', () => execFileSync('screencapture', ['-x', join(desktop, 'renamed picture.png')])))
    const before = new Set(await readdir(desktop))
    results.push(await arrives('the real keys', () => system('screenshot')))
    const made = (await readdir(desktop)).filter((name) => !before.has(name) && !name.startsWith('.'))
    results.push(`macOS wrote ${JSON.stringify(made)}`)
    results.push(await arrives('a recording', () => execFileSync('screencapture', ['-x', '-V', '2', join(desktop, 'Screen Recording 2026-12-28 at 4.43.00 PM.mov')]), ({ type }) => type === 'video'))
    const other = join(place, 'Shots')
    await mkdir(other)
    execFileSync('defaults', ['write', 'com.apple.screencapture', 'location', other])
    try {
      await until('the new folder', async () => (await status()).folder === other)
      results.push(await arrives('the new folder', () => execFileSync('screencapture', ['-x', join(other, 'moved.png')])))
    } finally {
      execFileSync('defaults', ['delete', 'com.apple.screencapture', 'location'])
    }
    return `\n    ${results.join('\n    ')}`
  })

  await step('a copied file is a file for the other apps', async () => {
    await library.evaluate(async () => window.crumbs.copyItem((await window.crumbs.save({ kind: 'file', name: 'price list.txt', mime: 'text/plain', bytes: new TextEncoder().encode('chairs') })).id))
    const pasted = execFileSync('osascript', ['-e', 'POSIX path of (the clipboard as «class furl»)'], { encoding: 'utf8' }).trim()
    assert.equal(await readFile(pasted, 'utf8'), 'chairs')
    return pasted.split('/').at(-1)
  })

  await step('the cross of the settings closes them in a low window', async () => {
    await library.getByRole('button', { name: 'Skip tutorial' }).click()
    const resize = (bounds) => app.evaluate(({ BrowserWindow }, next) => {
      const window = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes('library.html'))
      window.setBounds(next)
      window.focus()
      return window.getContentBounds()
    }, bounds)
    const content = await resize({ ...libraryBounds, height: 520 })
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap(({ submenu }) => submenu.items).find(({ label }) => label.startsWith('Settings')).click())
    const settings = library.getByRole('dialog', { name: 'Settings' })
    const cross = settings.getByRole('button', { name: 'Close dialog' })
    await cross.waitFor()
    await sleep(800)
    const box = await cross.boundingBox()
    shoot('settings')
    system('click', content.x + box.x + box.width / 2, content.y + box.y + box.height / 2)
    await settings.waitFor({ state: 'detached', timeout: 3000 }).finally(async () => {
      await library.keyboard.press('Escape')
      await resize(libraryBounds)
    })
    return `the cross was ${Math.round(box.y + box.height / 2)} px below the top`
  })

  await library.evaluate(() => window.crumbs.updateSettings({ addsScreenshots: false }))

  const note = join(place, 'Another app.txt')
  await writeFile(note, 'This window belongs to another app.\n'.repeat(12))
  openWith('-a', 'TextEdit', note)
  const order = () => {
    const windows = JSON.parse(system('windows'))
    const place = (matches) => windows.findIndex(matches)
    return {
      other: place(({ app: name, layer }) => name === 'TextEdit' && layer === 0),
      library: place(({ pid, bounds }) => pid === crumbsPid && bounds.Width === libraryBounds.width && bounds.Height === libraryBounds.height)
    }
  }

  await step('Crumbs opens its window with the pointer resting on the floating button', async () => {
    const bundle = process.env.CRUMBS_APP.replace(/\/Contents\/MacOS\/[^/]+$/, '')
    await app.evaluate(({ app: crumbs, BrowserWindow }) => {
      globalThis.happened = []
      for (const name of ['activate', 'did-become-active']) crumbs.prependListener(name, () => globalThis.happened.push(name))
      BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).on('hide', () => globalThis.happened.push('hidden'))
    })
    system('move', orb.x + orb.width / 2, orb.y + orb.height / 2)
    const seen = []
    for (const [how, ask] of [
      ['opened from outside', () => openWith(bundle)],
      ['asked from inside', () => app.evaluate(({ app: crumbs }) => void crumbs.emit('activate'))]
    ]) {
      openWith('-a', 'TextEdit')
      await until('TextEdit in front', () => system('front') === 'TextEdit')
      await sleep(600)
      await app.evaluate(() => { globalThis.happened = [] })
      await ask()
      await until(`Crumbs in front, ${how}`, () => system('front') === 'Crumbs')
      await sleep(1000)
      const order = await app.evaluate(() => globalThis.happened.join(', '))
      seen.push(`${how}: ${order}`)
      if (!(await boundsOf('library.html'))) {
        shoot('window-hidden')
        throw new Error(`the window is hidden, ${seen.join('; ')}`)
      }
    }
    return seen.join('; ')
  })

  const clickBehindTextEdit = async (name) => {
    await until('TextEdit in front', () => system('front') === 'TextEdit' && order().other >= 0)
    await sleep(600)
    shoot(`before-${name}`)
    const before = order()
    assert.ok(before.other >= 0 && before.other < before.library, `before: ${JSON.stringify(before)}`)
    const states = []
    system('click', orb.x + orb.width / 2, orb.y + orb.height / 2)
    for (let tries = 0; tries < 10; tries++) {
      states.push({ front: system('front'), ...order() })
      await sleep(150)
    }
    shoot(`after-${name}`)
    const reacted = await boundsOf('#overlay') ?? await boundsOf('#dock')
    assert.ok(reacted, 'the button did not react to the click')
    assert.ok(states.every(({ library, other }) => library === -1 || other < library), JSON.stringify(states))
    return JSON.stringify(states.at(-1))
  }

  await step('a click on the floating button leaves the library behind the other app', async () => {
    openWith('-a', 'TextEdit')
    return clickBehindTextEdit('click')
  })

  await step('a click still leaves the library behind after macOS did not bring Crumbs to the front', async () => {
    await (await page('#overlay')).evaluate(() => window.crumbs.capture.overlay.close())
    await until('the overlay closed', async () => !(await boundsOf('#overlay')))
    await until('the button back', () => boundsOf('#button'))
    system('move', orb.x + orb.width / 2, orb.y + orb.height / 2)
    const askInVain = async () => {
      await app.evaluate(({ app: crumbs, BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes('library.html'))
        window.showInactive()
        window.blur()
        const quiet = [[window, 'show'], [window, 'focus'], [crumbs, 'focus']].map(([target, name]) => [target, name, target[name]])
        for (const [target, name] of quiet) target[name] = () => {}
        crumbs.emit('activate')
        for (const [target, name, real] of quiet) target[name] = real
      })
      openWith('-a', 'TextEdit', note)
      await sleep(1200)
      assert.ok(await boundsOf('library.html'), 'the library was not open behind the other app')
    }
    await askInVain()
    await app.evaluate(({ app: crumbs }) => void crumbs.emit('did-become-active'))
    await until('the library hidden, not kept by an old request', async () => !(await boundsOf('library.html')))
    await askInVain()
    return clickBehindTextEdit('late-click')
  })

  await step('the real ⌘Q closes the window and Crumbs keeps working', async () => {
    const isRunning = () => app.process().exitCode === null && app.process().signalCode === null
    const bundle = process.env.CRUMBS_APP.replace(/\/Contents\/MacOS\/[^/]+$/, '')
    await (await page('#overlay')).evaluate(() => window.crumbs.capture.overlay.close())
    await until('the overlay closed', async () => !(await boundsOf('#overlay')))
    for (const time of [1, 2, 3]) {
      openWith(bundle)
      await until(`Crumbs in front, time ${time}`, async () => system('front') === 'Crumbs' && await boundsOf('library.html'))
        .catch((error) => { shoot('not-in-front'); throw new Error(`${error.message}; in front: ${system('front')}`) })
      await sleep(600)
      system('command-q')
      await until(`the window closed, time ${time}`, async () => !(await boundsOf('library.html')))
        .catch((error) => { shoot('not-closed'); throw new Error(`${error.message}; in front: ${system('front')}`) })
      await sleep(2000)
      assert.ok(isRunning(), 'Crumbs quit')
    }
    shoot('closed-with-keys')
    assert.ok(await boundsOf('#button'), 'the floating button went away')
    assert.ok(await library.evaluate(async () => (await window.crumbs.save({ kind: 'text', text: 'saved in the background' })).id))
    openWith(bundle)
    await until('the window open again', () => boundsOf('library.html'))
    assert.equal(await app.evaluate(() => process.pid), crumbsPid)
    return 'still running, and the same Crumbs opened again'
  })
} finally {
  const running = app.process()
  const hasQuit = await Promise.race([app.close().then(() => true), sleep(15_000, false)])
  if (!hasQuit) {
    failures++
    console.log('BAD Crumbs did not quit')
    running.kill('SIGKILL')
  }
  try { execFileSync('killall', ['TextEdit']) } catch { console.log('    TextEdit was already closed') }
  await rm(place, { recursive: true, force: true })
}
process.exitCode = failures ? 1 : 0
