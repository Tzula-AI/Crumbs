import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { openPrivateDesktop } from './private-desktop.mjs'

const root = join(import.meta.dirname, '..')
const electron = join(root, 'node_modules/electron/dist/electron')
const PORT = 9300 + Math.floor(Math.random() * 500)
const BUTTON = [1380, 450]
if (process.platform !== 'linux') throw new Error('This check runs on Linux.')

const desktop = await openPrivateDesktop()
const place = await mkdtemp(join(tmpdir(), 'crumbs-hands-'))
const userData = join(place, 'data')
const files = join(place, 'files')
const opened = join(place, 'opened.txt')
const env = { ...desktop.env, PATH: `${join(place, 'bin')}:${process.env.PATH}` }
const input = (...args) => desktop.input(...args)
const press = (key) => input('key', key)
const children = []
const start = (command, args, extra = {}) => {
  const child = spawn(command, args, { env: { ...env, ...extra }, stdio: 'ignore' })
  children.push(child)
  return child
}
const until = async (what, check, limitMs = 15_000) => {
  const started = Date.now()
  while (Date.now() - started < limitMs) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}
const step = async (name, run) => {
  await run()
  console.log(`ok  ${name}`)
}

async function ask(part, expression) {
  const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((reply) => reply.json(), () => [])
  const page = pages.find(({ url }) => url.includes(part))
  if (!page) return undefined
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  const { promise, resolve } = Promise.withResolvers()
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  socket.onmessage = ({ data }) => resolve(JSON.parse(data).result?.result?.value)
  socket.onerror = () => resolve(undefined)
  const answer = await Promise.race([promise, sleep(4000)])
  socket.close()
  return answer
}
const items = () => ask('library.html', 'window.crumbs.query({}).then(({ items }) => items.map(({ id, type, fileName, title, note, isPrivate }) => ({ id, type, fileName, title, note, isPrivate })))')
const dockText = () => ask('#dock', 'document.body.innerText')
const overlayIsOpen = async () => (await ask('#overlay', `document.querySelectorAll('.bar').length`)) === 1
const ownerOf = () => readlink(join(userData, 'SingletonLock')).then((lock) => Number(lock.split('-').at(-1)), () => 0)
const isAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const isReady = () => until('Crumbs ready', async () => (await ask('#overlay', 'document.readyState')) === 'complete' && await items(), 30_000)
const launch = async () => {
  start(process.env.CRUMBS_APP ?? electron, [...(process.env.CRUMBS_APP ? [] : [root]), `--remote-debugging-port=${PORT}`, '--password-store=basic'], { CRUMBS_USER_DATA: userData })
  await isReady()
}
const quit = async () => {
  const pid = await ownerOf()
  process.kill(pid, 'SIGTERM')
  await until('closed', () => !isAlive(pid), 12_000)
}
const flick = async ([fromX, fromY], [toX, toY] = BUTTON) => {
  input('mousemove', fromX, fromY)
  await sleep(150)
  input('mousedown', 1)
  for (let count = 1; count <= 12; count++) {
    input('mousemove', Math.round(fromX + (toX - fromX) * count / 12), Math.round(fromY + (toY - fromY) * count / 12))
    await sleep(35)
  }
  await sleep(200)
  input('mouseup', 1)
}
const countBecomes = (count) => until(`${count} items`, async () => (await items()).length === count)
const noteField = () => until('note field', () => ask('#dock', `document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Note'`))

const sent = []
const ai = createServer(async (request, reply) => {
  let body = ''
  for await (const chunk of request) body += chunk
  sent.push(body)
  reply.setHeader('Content-Type', 'application/json')
  reply.statusCode = 400
  reply.end('{"error":{"message":"Not today"}}')
}).listen(0, '127.0.0.1')
await new Promise((ready) => ai.once('listening', ready))
let browser

try {
  await mkdir(join(place, 'bin'))
  await mkdir(join(files, 'few/folder/deeper'), { recursive: true })
  await mkdir(join(files, 'many/full'), { recursive: true })
  await mkdir(userData)
  await writeFile(join(place, 'bin/xdg-open'), `#!/bin/sh\necho "$1" >> '${opened}'\n`)
  await chmod(join(place, 'bin/xdg-open'), 0o755)
  await writeFile(join(files, 'few/folder/one.txt'), 'one')
  await writeFile(join(files, 'few/folder/two.md'), '# two')
  await writeFile(join(files, 'few/folder/deeper/three.txt'), 'three')
  for (let count = 0; count < 51; count++) await writeFile(join(files, `many/full/${count}.txt`), String(count))
  await writeFile(join(userData, 'ai.local.json'), JSON.stringify({ baseUrl: `http://127.0.0.1:${ai.address().port}`, model: 'test', key: 'test' }))
  await writeFile(join(place, 'holder.js'), `const { app, globalShortcut } = require('electron'); app.whenReady().then(() => globalShortcut.register('Ctrl+Shift+1', () => {}))`)
  await writeFile(join(place, 'page.html'), '<!doctype html><title>Things</title><body style="margin:20px"><canvas width="300" height="200"></canvas><img width="300" height="200" style="display:block"><p><a href="https://example.invalid/chair" style="font-size:30px">A chair</a></p><script>const c=document.querySelector("canvas"),p=c.getContext("2d");p.fillStyle="#b0522d";p.fillRect(0,0,300,200);p.fillStyle="#204060";p.fillRect(40,40,90,90);document.querySelector("img").src=c.toDataURL();c.remove()</script>')

  const holder = start(electron, [join(place, 'holder.js'), '--password-store=basic'], { XDG_CONFIG_HOME: join(place, 'holder') })
  await sleep(2500)
  await launch()

  await step('a shortcut another app holds is named once and works after the app lets go', async () => {
    await until('told', async () => (await dockText())?.includes('Another app uses Ctrl+Shift+1'))
    assert.deepEqual(await ask('library.html', 'window.crumbs.shortcutProblems()'), ['shortcutCapture'])
    await quit()
    await launch()
    await sleep(2000)
    assert.ok(!(await dockText())?.includes('Another app'))
    holder.kill()
    await sleep(1000)
    const library = input('search', '--onlyvisible', '--name', '^Crumbs$').trim().split('\n').at(-1)
    input('windowminimize', library)
    await sleep(500)
    input('windowactivate', library)
    await until('claimed again', async () => (await ask('library.html', 'window.crumbs.shortcutProblems()')).length === 0)
    press('ctrl+shift+1')
    await until('overlay open', overlayIsOpen)
    press('Escape')
    await sleep(500)
  })

  await step('while a shortcut is recorded, our own do nothing', async () => {
    await ask('library.html', 'window.crumbs.setRecordingShortcut(true)')
    press('ctrl+shift+1')
    await sleep(700)
    assert.equal(await overlayIsOpen(), false)
    await ask('library.html', 'window.crumbs.setRecordingShortcut(false)')
    press('ctrl+shift+1')
    await until('overlay open', overlayIsOpen)
    press('Escape')
    await sleep(500)
  })

  await step('a picture and a link flicked from a browser onto the button are saved', async () => {
    browser = await chromium.launchPersistentContext(join(place, 'browser'), {
      executablePath: process.env.CRUMBS_BROWSER ?? ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync),
      headless: false, viewport: null, env, args: ['--window-position=300,20', '--window-size=900,800', '--password-store=basic']
    })
    const page = browser.pages()[0]
    await page.goto(`file://${join(place, 'page.html')}`)
    await sleep(1500)
    const centerOf = (selector) => page.evaluate((wanted) => {
      const { x, y, width, height } = document.querySelector(wanted).getBoundingClientRect()
      return [screenX + (outerWidth - innerWidth) / 2 + x + width / 2, screenY + outerHeight - innerHeight + y + height / 2 - 20].map(Math.round)
    }, selector)
    await flick(await centerOf('img'))
    await countBecomes(1)
    await flick(await centerOf('a'))
    await countBecomes(2)
    assert.deepEqual((await items()).map(({ type }) => type), ['link', 'image'])
    await browser.close()
    browser = undefined
  })

  if (!existsSync('/usr/bin/dolphin')) console.log('--  drops from a file manager (Dolphin is not installed)')
  else await step('a folder from the file manager gives its files, a very full one says why not', async () => {
    const dropFolderIn = async (name) => {
      const manager = start('dolphin', ['--new-window', join(files, name)])
      await sleep(5000)
      const window = input('search', '--onlyvisible', '--class', 'dolphin').trim().split('\n').at(-1)
      input('windowmove', window, 100, 60)
      input('windowsize', window, 900, 600)
      input('windowactivate', window)
      await sleep(800)
      await flick([260, 150])
      return manager
    }
    const few = await dropFolderIn('few')
    await countBecomes(4)
    assert.deepEqual((await items()).slice(0, 2).map(({ fileName }) => fileName).sort(), ['one.txt', 'two.md'])
    few.kill()
    await sleep(500)
    const many = await dropFolderIn('many')
    await until('told', async () => (await dockText())?.includes('This folder has more than 50 files.'))
    assert.equal((await items()).length, 4)
    many.kill()
    await sleep(500)
  })

  await step('kept private in the note field, nothing about it is ever sent', async () => {
    await sleep(4000)
    sent.length = 0
    const before = (await items()).length
    press('ctrl+shift+1')
    await until('overlay open', overlayIsOpen)
    await sleep(400)
    press('f')
    await noteField()
    await sleep(1200)
    assert.equal(sent.length, 0)
    press('shift+Tab')
    await sleep(100)
    press('space')
    await until('private at once', async () => (await items())[0].isPrivate)
    press('Tab')
    await sleep(100)
    input('type', 'my own')
    press('Return')
    await until('note kept', async () => (await items())[0].note === 'my own')
    await sleep(3500)
    assert.equal((await items()).length, before + 1)
    assert.equal(sent.length, 0)
  })

  await step('not kept private, it is sent after the note closes', async () => {
    press('ctrl+shift+1')
    await until('overlay open', overlayIsOpen)
    await sleep(400)
    press('f')
    await noteField()
    await sleep(1500)
    assert.equal(sent.length, 0)
    press('Return')
    await until('sent', () => sent.length > 0)
  })

  await step('files open as a copy with their own name, scripts are only shown', async () => {
    const save = (name, words) => ask('library.html', `window.crumbs.save({ kind: 'file', name: '${name}', mime: '', bytes: new TextEncoder().encode('${words}') }).then(({ id }) => id)`)
    const [paper, script] = [await save('Price list.txt', 'chairs'), await save('run me.sh', 'echo no')]
    assert.equal(await ask('library.html', `window.crumbs.openFile('${paper}')`), 'opened')
    const path = await until('opened', () => readFile(opened, 'utf8').then((text) => text.trim().split('\n').at(-1), () => ''))
    assert.ok(path.endsWith('/Price list.txt'), path)
    assert.equal(await readFile(path.replace(/^file:\/\//, ''), 'utf8'), 'chairs')
    assert.equal(await ask('library.html', `window.crumbs.openFile('${script}')`), 'shown-in-folder')
    await sleep(500)
    assert.ok(!(await readFile(opened, 'utf8')).includes('run me.sh'))
  })
  console.log('All real input checks passed')
} catch (error) {
  await mkdir(join(import.meta.dirname, 'shots'), { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-video_size', '1440x900', '-i', desktop.env.DISPLAY, '-frames:v', '1', join(import.meta.dirname, 'shots/hands-failure.png')], { env: desktop.env })
  console.error(error)
  process.exitCode = 1
} finally {
  await browser?.close().catch(() => {})
  const pid = await ownerOf()
  if (pid && isAlive(pid)) process.kill(pid, 'SIGTERM')
  await sleep(1500)
  for (const child of children) child.kill()
  ai.close()
  await desktop.close()
  await rm(place, { recursive: true, force: true })
}
process.exit()
