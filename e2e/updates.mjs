import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { openPrivateDesktop } from './private-desktop.mjs'

if (process.platform !== 'linux') throw new Error('This check runs on Linux.')
const root = join(import.meta.dirname, '..')
const scratch = await mkdtemp(join(tmpdir(), 'crumbs-updates-'))
const [home, userData, builds] = ['data', 'user', 'builds'].map((name) => join(scratch, name))
const PORT = 9300 + Math.floor(Math.random() * 500)
const [OLD, NEW, BROKEN] = ['0.1.1', '0.1.2', '0.1.3']
const files = new Map()
let latest = null
let isStalled = false

const server = createServer((request, reply) => {
  const { origin } = server
  if (request.url.endsWith('/releases/latest')) {
    if (!latest) return reply.writeHead(404).end('{}')
    const assets = [...files].filter(([name]) => name.includes(latest) || name === 'SHA256SUMS.txt').map(([name, bytes]) => ({ name, size: bytes.length, browser_download_url: `${origin}/download/${name}` }))
    return reply.end(JSON.stringify({ tag_name: `v${latest}`, draft: false, prerelease: false, assets }))
  }
  const name = request.url.split('/').at(-1)
  if (request.url.startsWith('/download/')) return reply.writeHead(302, { location: `${origin}/stored/${name}` }).end()
  const bytes = files.get(name)
  if (!bytes) return reply.writeHead(404).end()
  reply.writeHead(200, { 'content-length': bytes.length })
  if (isStalled && name !== 'SHA256SUMS.txt') return reply.write(bytes.subarray(0, 1_000_000))
  return reply.end(bytes)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
server.origin = `http://127.0.0.1:${server.address().port}`

const shell = (command, args, env = {}) => execFileSync(command, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] })
const step = async (name, run) => {
  const started = performance.now()
  await run()
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}
const until = async (what, check, limitMs = 30_000) => {
  const started = Date.now()
  while (Date.now() - started < limitMs) {
    const found = await check()
    if (found) return found
    await sleep(150)
  }
  throw new Error(`Timed out: ${what}`)
}

async function pack(version) {
  const output = join(builds, version)
  shell(join(root, 'node_modules/.bin/electron-builder'), ['--linux', 'dir', '--x64', '--publish', 'never', '-c.electronDist=node_modules/electron/dist', `-c.extraMetadata.version=${version}`, `-c.directories.output=${output}`])
  const folder = join(output, `Crumbs-${version}-linux-x64`)
  await cp(join(output, 'linux-unpacked'), folder, { recursive: true, verbatimSymlinks: true })
  await cp(join(root, 'resources/icon.png'), join(folder, 'crumbs.png'))
  await cp(join(root, 'scripts/install-linux.sh'), join(folder, 'install.sh'))
  return folder
}

async function publish(version, folder) {
  const name = `Crumbs-${version}-linux-x64.tar.gz`
  shell('tar', ['-czf', join(builds, name), '-C', join(folder, '..'), `Crumbs-${version}-linux-x64`])
  files.set(name, await readFile(join(builds, name)))
  const sums = [...files].filter(([file]) => file !== 'SHA256SUMS.txt').map(([file, bytes]) => `${createHash('sha256').update(bytes).digest('hex')}  ${file}\n`)
  files.set('SHA256SUMS.txt', Buffer.from(sums.join('')))
  latest = version
}

async function ask(expression) {
  const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((reply) => reply.json(), () => [])
  const page = pages.find(({ url }) => url.includes('library.html'))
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
const status = () => ask('window.crumbs.updateStatus()')
const inState = (state) => until(state, async () => (await status())?.state === state && status())
const press = (label) => until(`button ${label}`, () => ask(`(() => { const button = [...document.querySelectorAll('button')].find((one) => one.innerText.trim() === ${JSON.stringify(label)}); button?.click(); return !!button })()`))
const says = (words) => until(words, () => ask(`document.body.innerText.includes(${JSON.stringify(words)})`))
const app = join(home, 'crumbs/app/crumbs')
const running = async () => {
  const found = []
  for (const pid of (await readdir('/proc')).filter((name) => /^\d+$/.test(name))) if ((await readlink(join('/proc', pid, 'exe')).catch(() => '')).startsWith(app)) found.push(Number(pid))
  return found
}

let desktop
let bridge
try {
  await mkdir(builds, { recursive: true })
  await step('three versions packed with the test release address', async () => {
    shell('npm', ['run', 'build'], { CRUMBS_TEST_RELEASES: server.origin })
    for (const version of [OLD, NEW, BROKEN]) await pack(version)
    shell('bash', [join(builds, OLD, `Crumbs-${OLD}-linux-x64`, 'install.sh')], { XDG_DATA_HOME: home })
  })
  desktop = await openPrivateDesktop()
  spawn(app, [`--remote-debugging-port=${PORT}`, '--password-store=basic', ...(process.env.CRUMBS_NO_SANDBOX ? ['--no-sandbox'] : [])], { env: { ...desktop.env, XDG_DATA_HOME: home, CRUMBS_USER_DATA: userData }, stdio: 'ignore', detached: true }).unref()

  await step('a hidden repository gives a plain sentence', async () => {
    await until('started', async () => (await status())?.currentVersion === OLD)
    await ask('window.crumbs.updateSettings({ hasFinishedSetup: true }).then(() => window.crumbs.save({ kind: "text", text: "Kept through the update" })).then(() => location.reload())')
    await until('library', status)
    assert.equal((await ask('window.crumbs.checkForUpdate()')).problem, 'No downloads have been published yet.')
    await says('No downloads have been published yet.')
  })
  await step('the new version is offered, and nothing is downloaded yet', async () => {
    await publish(NEW, join(builds, NEW, `Crumbs-${NEW}-linux-x64`))
    await ask('window.crumbs.checkForUpdate()')
    await says(`Crumbs ${NEW} is ready to download`)
    assert.deepEqual(await readdir(join(userData, 'updates')), [])
  })
  await step('a download can be cancelled and leaves no files', async () => {
    isStalled = true
    await press('Update')
    await until('some bytes', async () => (await readdir(join(userData, 'updates', NEW)).catch(() => [])).length)
    await press('Cancel')
    await inState('available')
    assert.deepEqual(await readdir(join(userData, 'updates')), [])
    isStalled = false
  })
  await step('it downloads and is checked', async () => {
    await ask('localStorage.clear(), location.reload()')
    await press('Update')
    await inState('ready')
  })
  await step('a restart installs it while a browser bridge still runs, and keeps the library', async () => {
    const script = join(scratch, 'host.cjs')
    await writeFile(script, 'setInterval(() => {}, 1000)')
    bridge = spawn(app, [script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' })
    await press('Restart to update')
    await until('new version', async () => (await status())?.currentVersion === NEW, 60_000)
    assert.equal(bridge.exitCode, null)
    const notes = await ask('window.crumbs.query({}).then(({ items }) => items.map(({ note }) => note))')
    assert.deepEqual(notes, ['Kept through the update'])
    await until('old files gone', async () => (await readdir(join(userData, 'updates'))).length === 0)
    assert.equal(existsSync(join(home, 'crumbs/app.old')), false)
  })
  await step('an install that fails leaves the app working, and it says so', async () => {
    const folder = join(builds, BROKEN, `Crumbs-${BROKEN}-linux-x64`)
    await writeFile(join(folder, 'install.sh'), 'exit 1\n')
    await publish(BROKEN, folder)
    await ask('window.crumbs.checkForUpdate()')
    await press('Update')
    await inState('ready')
    await press('Restart to update')
    await says(`Crumbs ${BROKEN} could not be installed. You still have ${NEW}.`)
    assert.equal((await status()).currentVersion, NEW)
  })
} finally {
  bridge?.kill()
  for (const pid of await running()) try { process.kill(pid, 'SIGKILL') } catch { continue }
  server.close()
  await desktop?.close()
  await sleep(500)
  await rm(scratch, { recursive: true, force: true })
  shell('npm', ['run', 'build'])
}
process.exit()
