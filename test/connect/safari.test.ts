import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Line } from '@shared/bridge'
import { prove, type SafariPlace } from '@shared/safari'
import { LARGEST_FRAME } from '../../src/bridge/framing'
import { SafariLink } from '../../src/main/connect/safari'
import { ConnectStore } from '../../src/main/connect/store'
import { WebSocketReader } from '../../src/main/connect/web-socket'

const SAFARI = 'safari-web-extension://3C1B7A52-0D0E-4E53-9C1C-6C2B8E0A8B11'

let home: string
let link: SafariLink
let store: ConnectStore
const welcomed = vi.fn()

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'crumbs-safari-'))
  mkdirSync(join(home, 'built'))
  writeFileSync(join(home, 'built/manifest.json'), '{}')
  welcomed.mockReset()
  store = new ConnectStore(join(home, 'connect.json'))
  link = new SafariLink({
    builtExtension: join(home, 'built'), folder: join(home, 'safari'), store,
    welcome: (hello) => {
      welcomed(hello)
      return { greeting: 'welcome', handlers: { double: (value: string) => value + value } }
    }
  })
})
afterEach(() => {
  link.stop()
  rmSync(home, { recursive: true, force: true })
})

const file = () => join(home, 'safari/connection.json')
const place = () => JSON.parse(readFileSync(file(), 'utf8')) as SafariPlace

function upgrade(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((done, fail) => {
    const asked = request({
      port, host: '127.0.0.1',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers }
    })
    asked.on('upgrade', ({ statusCode }, socket) => (socket.destroy(), done(statusCode!)))
    asked.on('response', ({ statusCode }) => done(statusCode!))
    asked.on('error', fail)
    asked.end()
  })
}

async function dial(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: SAFARI } } as unknown as string[])
  const waiting: ((message: Record<string, string>) => void)[] = []
  const early: Record<string, string>[] = []
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data)) as Record<string, string>
    const next = waiting.shift()
    if (next) next(message)
    else early.push(message)
  }
  const closed = new Promise<'closed'>((done) => { socket.onclose = () => done('closed') })
  const said = () => new Promise<Record<string, string>>((done) => (early.length ? done(early.shift()!) : waiting.push(done)))
  return { socket, closed, said }
}

async function greet({ port, secret }: SafariPlace, side: 'app' | 'extension' = 'extension', claimedPort = port) {
  const { socket, closed, said } = await dial(port)
  const { nonce } = await said()
  const nonces = { port: claimedPort, secret, appNonce: nonce, extensionNonce: 'mine' }
  socket.send(JSON.stringify({ nonce: 'mine', proof: await prove({ ...nonces, side }) }))
  return { socket, closed, nonces, answer: await Promise.race([said(), closed]) }
}

test('the extension and the app prove themselves to each other, then large messages pass whole', async () => {
  await link.turnOn()
  const { socket, answer, nonces } = await greet(place())
  expect(answer).toEqual({ proof: await prove({ ...nonces, side: 'app' }) })
  const line = new Line({ send: (message) => socket.send(JSON.stringify(message)) }, {})
  socket.onmessage = ({ data }) => line.receive(JSON.parse(String(data)))
  expect(await line.ask('hello', { role: 'extension', browser: 'Safari', canReadPages: true })).toBe('welcome')
  for (const size of [10, 200, 70_000, 600_000]) expect(await line.ask('double', 'é'.repeat(size))).toBe('é'.repeat(size * 2))
  socket.close()
})

test('a wrong secret, an echoed role and a proof for another port are all refused', async () => {
  await link.turnOn()
  const real = place()
  expect((await greet({ ...real, secret: 'guess' })).answer).toBe('closed')
  expect((await greet(real, 'app')).answer).toBe('closed')
  expect((await greet(real, 'extension', real.port + 1)).answer).toBe('closed')
  expect(welcomed).not.toHaveBeenCalled()
})

test('nothing is answered to a visitor that skips the proof', async () => {
  await link.turnOn()
  const { socket, closed, said } = await dial(place().port)
  await said()
  socket.send(JSON.stringify({ id: 1, ask: 'hello', with: { role: 'extension', browser: 'Safari', canReadPages: true } }))
  expect(await closed).toBe('closed')
  expect(welcomed).not.toHaveBeenCalled()
})

test('web pages, other extensions and other host names never get a socket', async () => {
  await link.turnOn()
  const { port } = place()
  const own = `127.0.0.1:${port}`
  expect(await upgrade(port, { Host: own, Origin: SAFARI })).toBe(101)
  for (const Origin of ['https://example.com', `http://${own}`, 'null', 'chrome-extension://abc', `${SAFARI}.example.com`, `https://a/?${SAFARI}`]) expect(await upgrade(port, { Host: own, Origin })).toBe(403)
  expect(await upgrade(port, { Host: own })).toBe(403)
  expect(await upgrade(port, { Host: `evil.example:${port}`, Origin: SAFARI })).toBe(403)
  expect((await fetch(`http://${own}/connection.json`)).status).toBe(404)
})

test('an agent cannot come in through the door for Safari', async () => {
  await link.turnOn()
  const { socket } = await greet(place())
  const line = new Line({ send: (message) => socket.send(JSON.stringify(message)) }, {})
  socket.onmessage = ({ data }) => line.receive(JSON.parse(String(data)))
  await expect(line.ask('hello', { role: 'agent' })).rejects.toThrow('Only the browser extension')
  expect(welcomed).not.toHaveBeenCalled()
  socket.close()
})

test('turning it off hangs up, stops listening, and forgets the secret', async () => {
  await link.turnOn()
  const before = place()
  expect(statSync(file()).mode & 0o777).toBe(0o600)
  const { closed } = await greet(before)
  const accepts = () => upgrade(before.port, { Origin: SAFARI }).then((status) => status === 101, () => false)
  expect(await accepts()).toBe(true)
  await link.turnOff()
  expect(await closed).toBe('closed')
  expect(await accepts()).toBe(false)
  expect(existsSync(join(home, 'safari'))).toBe(false)
  expect(link.folder).toBe('')
  await link.turnOn()
  expect(place().secret).not.toBe(before.secret)
})

test('an extension already in Safari still fits after Crumbs restarts', async () => {
  await link.turnOn()
  const before = place()
  link.stop()
  await link.turnOn()
  expect(place()).toEqual(before)
})

test('frames cut anywhere are read, and unmasked or huge ones are refused', () => {
  const heard: string[] = []
  const mask = [1, 2, 3, 4]
  const masked = (first: number, text: string) => Buffer.from([first, 0x80 | text.length, ...mask, ...[...Buffer.from(text)].map((byte, at) => byte ^ mask[at % 4])])
  const bytes = Buffer.concat([masked(0x01, 'one '), masked(0x89, 'ping'), masked(0x80, 'two'), masked(0x81, 'three')])
  const reader = () => new WebSocketReader({ text: (words) => heard.push(words), ping: (body) => heard.push(`${body}`), close: () => {} })
  for (const step of [1, 3, bytes.length]) {
    heard.length = 0
    const one = reader()
    for (let at = 0; at < bytes.length; at += step) one.push(Buffer.from(bytes.subarray(at, at + step)))
    expect(heard).toEqual(['ping', 'one two', 'three'])
  }
  expect(() => reader().push(Buffer.from([0x81, 1, 65]))).toThrow()
  const huge = Buffer.from([0x81, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, ...mask])
  huge.writeBigUInt64BE(BigInt(LARGEST_FRAME + 1), 2)
  expect(() => reader().push(huge)).toThrow('too large')
})
