import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, readlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { openPrivateDesktop } from './private-desktop.mjs'

const root = join(import.meta.dirname, '..')
const PORT = 9300 + Math.floor(Math.random() * 500)
const GAPS_SECONDS = [0, 3, 8, 30]
if (process.platform !== 'linux') throw new Error('This check runs on Linux.')

const startedAt = new Date()
const desktop = await openPrivateDesktop()
const userData = await mkdtemp(join(tmpdir(), 'crumbs-plain-'))
const press = (key) => desktop.input('key', key)
const packaged = process.env.CRUMBS_APP
const launch = () => spawn(packaged ?? join(root, 'node_modules/electron/dist/electron'), [...(packaged ? [] : [root]), `--remote-debugging-port=${PORT}`, '--password-store=basic'], {
  env: { ...desktop.env, CRUMBS_USER_DATA: userData }, stdio: 'ignore'
})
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
  const started = performance.now()
  await run()
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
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
  const answer = await Promise.race([promise, sleep(3000)])
  socket.close()
  return answer
}
const dockShows = (words) => ask('#dock', 'document.body.innerText').then((text) => text?.includes(words))
const items = () => ask('library.html', 'window.crumbs.query({}).then(({ items }) => items.map(({ type, note }) => ({ type, note })))')
const isReady = () => until('Crumbs ready', async () => (await ask('#dock', 'document.readyState')) === 'complete' && (await ask('#overlay', 'document.readyState')) === 'complete' && await items(), 30_000)
const ownerOf = (dir) => readlink(join(dir, 'SingletonLock')).then((lock) => Number(lock.split('-').at(-1)), () => 0)
const isAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const recordSound = async (note) => {
  await until('overlay open', async () => {
    press('ctrl+shift+1')
    await sleep(400)
    return (await ask('#overlay', `document.querySelectorAll('.bar').length`)) === 1
  })
  press('a')
  await until('recorder shown', () => dockShows('0:01'))
  press('ctrl+shift+1')
  await until('note field', () => ask('#dock', `document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Note'`))
  desktop.input('type', note)
  press('Return')
}

let app = launch()
try {
  await isReady()

  await step('every page runs in its sandbox', async () => {
    const pages = []
    for (const pid of (await readdir('/proc')).filter((name) => /^\d+$/.test(name))) {
      const command = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')
      if (command.includes('--type=renderer') && command.includes(userData)) pages.push(/Seccomp:\s*(\d)/.exec(await readFile(`/proc/${pid}/status`, 'utf8'))[1])
    }
    assert.ok(pages.length >= 4 && pages.every((mode) => mode === '2'), String(pages))
  })

  for (const gap of GAPS_SECONDS) await step(`two recordings ${gap} s apart keep both notes`, async () => {
    const before = (await items()).length
    await recordSound(`one${gap}`)
    await sleep(gap * 1000)
    await recordSound(`two${gap}`)
    await until('both saved', async () => {
      const now = await items()
      return now.length === before + 2 && now[0].note === `two${gap}` && now[1].note === `one${gap}`
    })
  })

  await step('notes typed right after a recording are kept', async () => {
    await recordSound('sound')
    for (let count = 0; count < 6; count++) {
      await sleep(150 + count * 120)
      press('ctrl+shift+1')
      await sleep(500)
      press('f')
      await until('note field', () => ask('#dock', `document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Note'`))
      desktop.input('type', `quick${count}`)
      press('Return')
    }
    await until('notes kept', async () => (await items()).slice(0, 6).every(({ note }, index) => note === `quick${5 - index}`))
  })

  await step('opened again while it quits, it comes back with the last note', async () => {
    await recordSound('last')
    const old = await ownerOf(userData)
    const started = Date.now()
    process.kill(old, 'SIGTERM')
    await sleep(40)
    launch()
    await until('the old one gone', () => !isAlive(old), 10_000)
    console.log(`    closed in ${Date.now() - started} ms`)
    await isReady()
    assert.notEqual(await ownerOf(userData), old)
    assert.equal((await items())[0].note, 'last')
  })

  await step('told to quit while recording, it keeps the sound and ends in time', async () => {
    const before = (await items()).length
    press('ctrl+shift+1')
    await sleep(500)
    press('a')
    await until('recorder shown', () => dockShows('0:01'))
    const pid = await ownerOf(userData)
    process.kill(pid, 'SIGTERM')
    await until('closed', () => !isAlive(pid), 10_000)
    app = launch()
    await isReady()
    assert.equal((await items()).length, before + 1)
  })

  await step('nothing of Crumbs crashed', () => {
    const since = `${startedAt.toLocaleString('sv-SE')}`
    let dumps = ''
    try {
      dumps = execFileSync('coredumpctl', ['--no-pager', '--no-legend', 'list', '--since', since], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
    } catch {
      dumps = ''
    }
    assert.ok(!/electron|crumbs/i.test(dumps), dumps)
  })
  console.log('All plain launch checks passed')
} finally {
  const pid = await ownerOf(userData)
  if (pid && isAlive(pid)) process.kill(pid, 'SIGTERM')
  await sleep(1500)
  await desktop.close()
  await rm(userData, { recursive: true, force: true })
}
process.exit()
