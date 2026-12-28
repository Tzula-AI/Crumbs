import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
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
const shoot = (name) => {
  try { execFileSync('screencapture', ['-x', join(shots, `mac-${name}.png`)]) } catch (error) { console.log(`    no picture of ${name}: ${error.message}`) }
}
const until = async (what, check) => {
  for (let tries = 0; tries < 150; tries++) {
    const found = await check()
    if (found) return found
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}

const app = await _electron.launch({ executablePath: process.env.CRUMBS_APP, timeout: 60_000, env: { ...process.env, CRUMBS_USER_DATA: join(place, 'data') } }).catch((error) => { shoot('did-not-start'); throw error })
let failures = 0
const step = async (name, run) => {
  try { console.log(`ok  ${name}`, (await run()) ?? '') } catch (error) { failures++; console.log(`BAD ${name}: ${error.message}`) }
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

  const tryOut = async (name, run) => {
    await app.evaluate(({ BrowserWindow }, code) => new Function('window', code)(BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes('#button'))), run)
    await sleep(700)
    shoot(name)
  }
  await sleep(1500)
  shoot('orb-1-launch')
  await tryOut('orb-2-invalidate', 'window.webContents.invalidate()')
  await tryOut('orb-3-opacity', 'window.setOpacity(0); setTimeout(() => window.setOpacity(1), 100)')
  await tryOut('orb-4-hide', 'window.hide(); setTimeout(() => window.showInactive(), 100)')
  await tryOut('orb-5-bounds', 'const b = window.getBounds(); window.setBounds({ ...b, width: b.width + 1 }); window.setBounds(b)')

  const note = join(place, 'Another app.txt')
  await writeFile(note, 'This window belongs to another app.\n'.repeat(12))
  execFileSync('open', ['-a', 'TextEdit', note])
  await until('TextEdit in front', () => system('front') === 'TextEdit')
  await sleep(1200)
  shoot('before-click')
  const order = () => {
    const windows = JSON.parse(system('windows'))
    const place = (matches) => windows.findIndex(matches)
    return {
      other: place(({ app: name, layer }) => name === 'TextEdit' && layer === 0),
      library: place(({ pid, bounds }) => pid === crumbsPid && bounds.Width === libraryBounds.width && bounds.Height === libraryBounds.height)
    }
  }

  await step('a click on the floating button leaves the library behind the other app', async () => {
    const before = order()
    assert.ok(before.other >= 0 && before.other < before.library, `before: ${JSON.stringify(before)}`)
    const states = []
    system('click', orb.x + orb.width / 2, orb.y + orb.height / 2)
    for (let tries = 0; tries < 10; tries++) {
      states.push({ front: system('front'), ...order() })
      await sleep(150)
    }
    shoot('after-click')
    const reacted = await boundsOf('#overlay') ?? await boundsOf('#dock')
    assert.ok(reacted, 'the button did not react to the click')
    assert.ok(states.every(({ library, other }) => library === -1 || other < library), JSON.stringify(states))
    return JSON.stringify(states.at(-1))
  })
} finally {
  await app.evaluate(({ app: running }) => running.exit(0)).catch(() => {})
  try { execFileSync('killall', ['TextEdit']) } catch { console.log('    TextEdit was already closed') }
  await rm(place, { recursive: true, force: true })
}
process.exitCode = failures ? 1 : 0
