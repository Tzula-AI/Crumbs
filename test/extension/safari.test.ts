import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Line } from '@shared/bridge'
import { SafariLink } from '../../src/main/connect/safari'
import { ConnectStore } from '../../src/main/connect/store'
import { acceptKey, textFrame, WebSocketReader } from '../../src/main/connect/web-socket'

const ORIGIN = 'safari-web-extension://3C1B7A52-0D0E-4E53-9C1C-6C2B8E0A8B11'
const NodeSocket = WebSocket
class SafariSocket extends NodeSocket {
  constructor(address: string) {
    super(address, { headers: { Origin: ORIGIN } } as unknown as string[])
  }
}

let home: string
let link: SafariLink
let place: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'crumbs-safari-client-'))
  mkdirSync(join(home, 'built'))
  writeFileSync(join(home, 'built/manifest.json'), '{}')
  link = new SafariLink({
    builtExtension: join(home, 'built'), folder: join(home, 'safari'), store: new ConnectStore(join(home, 'connect.json')),
    welcome: () => ({ greeting: 'welcome', handlers: {} })
  })
  vi.stubGlobal('WebSocket', SafariSocket)
  vi.stubGlobal('location', { protocol: 'safari-web-extension:' })
  vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => path } })
  vi.stubGlobal('fetch', async () => new Response(place))
})
afterEach(() => {
  vi.unstubAllGlobals()
  link.stop()
  rmSync(home, { recursive: true, force: true })
})

async function connect() {
  const { connectSafari } = await import('../../extension/src/safari')
  const port = connectSafari()
  const heard: unknown[] = []
  const opened = new Promise<'open'>((done) => port.onMessage.addListener((message) => {
    heard.push(message)
    done('open')
  }))
  const left = new Promise<'left'>((done) => port.onDisconnect.addListener(() => done('left')))
  return { port, heard, opened, left }
}

test('the extension reaches the app with the file from its folder, and hears when it is turned off', async () => {
  await link.turnOn()
  place = readFileSync(join(home, 'safari/connection.json'), 'utf8')
  const { port, heard, opened, left } = await connect()
  expect(await Promise.race([opened, left])).toBe('open')
  expect(heard).toEqual([{ tell: 'app', with: { isOpen: true } }])
  const line = new Line({ send: (message) => port.postMessage(message) }, {})
  port.onMessage.addListener((message) => line.receive(message))
  expect(await line.ask('hello', { role: 'extension', browser: 'Safari', canReadPages: false })).toBe('welcome')
  await link.turnOff()
  expect(await left).toBe('left')
})

test('another program on the port learns nothing and is never obeyed', async () => {
  const sockets: Socket[] = []
  const sent: string[] = []
  const impostor = createServer().on('upgrade', ({ headers }, stream) => {
    const socket = stream as Socket
    sockets.push(socket)
    const reader = new WebSocketReader({
      text: (words) => {
        sent.push(words)
        socket.write(textFrame({ proof: JSON.parse(words).proof }))
        socket.write(textFrame({ id: 1, ask: 'pages' }))
      },
      ping: () => {}, close: () => socket.end()
    })
    socket.on('data', (bytes: Buffer) => reader.push(bytes))
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(headers['sec-websocket-key']!)}\r\n\r\n`)
    socket.write(textFrame({ nonce: 'chosen' }))
  })
  await new Promise<void>((done) => impostor.listen(0, '127.0.0.1', done))
  place = JSON.stringify({ port: (impostor.address() as AddressInfo).port, secret: 'the real secret' })
  const { heard, opened, left } = await connect()
  expect(await Promise.race([opened, left])).toBe('left')
  expect(heard).toEqual([])
  expect(sent).toHaveLength(1)
  expect(sent[0]).not.toContain('the real secret')
  for (const socket of sockets) socket.destroy()
  await new Promise((done) => impostor.close(done))
})
