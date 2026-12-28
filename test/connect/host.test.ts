import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { EXTENSION_ID, FIREFOX_ID, HOST_NAME } from '@shared/bridge'

let built: string
let dir: string
let host: ChildProcess | undefined
let server: Server | undefined

beforeAll(async () => {
  built = mkdtempSync(join(tmpdir(), 'crumbs-host-built-'))
  await build({
    configFile: false, logLevel: 'error', publicDir: false, resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { outDir: built, ssr: resolve('src/bridge/host.ts'), rollupOptions: { output: { format: 'cjs', entryFileNames: 'host.cjs' } } }
  })
}, 30_000)
afterAll(() => rmSync(built, { recursive: true, force: true }))
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'crumbs-host-')) })
afterEach(() => {
  host?.kill()
  server?.close()
  rmSync(dir, { recursive: true, force: true })
})

const place = (isExtensionOn: boolean) => writeFileSync(join(dir, 'place.json'), JSON.stringify({ socket: join(dir, 'app.sock'), isExtensionOn, open: { command: '/bin/true', args: [], env: {} } }))
const OURS = [`chrome-extension://${EXTENSION_ID}/`]
function start(args = OURS) {
  host = spawn(process.execPath, [join(built, 'host.cjs'), ...args], { env: { ...process.env, CRUMBS_BRIDGE: dir } })
  return new Promise<number | null>((done) => host!.once('exit', done))
}
async function listen(onVisit: (socket: Socket) => void) {
  server = createServer((socket) => {
    socket.on('error', () => {})
    onVisit(socket)
  })
  await new Promise<void>((done) => server!.listen(join(dir, 'app.sock'), done))
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

test('a host that is turned off leaves without calling the app', async () => {
  let visits = 0
  await listen(() => void visits++)
  place(false)
  expect(await start()).toBe(0)
  expect(visits).toBe(0)
})

test('a refusal is not followed by one call after another, and turning off ends the host', async () => {
  let visits = 0
  place(true)
  const ended = start()
  await pause(400)
  await listen((socket) => {
    visits++
    socket.end()
  })
  place(true)
  await pause(2600)
  expect(visits).toBe(1)
  place(false)
  expect(await ended).toBe(0)
}, 10_000)

test('a host in use ends as soon as the app turns the extension off and hangs up', async () => {
  const visited = Promise.withResolvers<Socket>()
  place(true)
  await listen(visited.resolve)
  const ended = start()
  const socket = await visited.promise
  place(false)
  socket.destroy()
  const started = performance.now()
  expect(await ended).toBe(0)
  expect(performance.now() - started).toBeLessThan(2000)
})

const manifest = `/home/ilse/.mozilla/native-messaging-hosts/${HOST_NAME}.json`
test.each([
  ['our extension in Chrome', OURS],
  ['our extension in Chrome on Windows', [...OURS, '--parent-window=0']],
  ['our extension in Firefox', [manifest, FIREFOX_ID]]
])('%s is let in', async (_, args) => {
  place(false)
  expect(await start(args)).toBe(0)
})

test.each([
  ['nobody', []],
  ['another extension in Chrome', ['chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/']],
  ['another extension in Firefox', [manifest, 'someone@example.org']],
  ['our name without a manifest', [FIREFOX_ID]],
  ['the manifest of another program', ['/home/ilse/.mozilla/native-messaging-hosts/other.json', FIREFOX_ID]],
  ['a manifest without its place', [`${HOST_NAME}.json`, FIREFOX_ID]],
  ['our name with more after it', [manifest, FIREFOX_ID, 'more']],
  ['a page that uses the name of our extension', ['https://example.org/', FIREFOX_ID]]
])('%s is refused', async (_, args) => {
  place(false)
  expect(await start(args)).toBe(1)
})
