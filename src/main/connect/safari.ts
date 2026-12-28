import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import type { BrowserFound } from '@shared/types'
import { isProof, prove, type SafariPlace } from '@shared/safari'
import { hostGuest, type Welcome } from './guest-line'
import { copyFolder } from './install'
import { listenNear } from './local-port'
import type { ConnectStore } from './store'
import { acceptKey, closeFrame, pongFrame, textFrame, WebSocketReader } from './web-socket'

export interface SafariOptions {
  builtExtension: string
  folder: string
  store: ConnectStore
  welcome: Welcome
}

const SAFARI_ORIGIN = /^safari-web-extension:\/\/[\w-]+$/i
const PROOF_DEADLINE_MS = 5000
const SECRET_BYTES = 32
const SAFARI: BrowserFound = { name: 'Safari', kind: 'safari', address: '', isLasting: false, isClosedOff: false }

export class SafariLink {
  private server: Server | null = null
  private place: SafariPlace | null = null
  private readonly sockets = new Set<Socket>()

  constructor(private readonly options: SafariOptions) {}

  get folder(): string {
    return this.place ? this.options.folder : ''
  }

  found(isOn: boolean): BrowserFound[] {
    return isOn && !this.place ? [] : [SAFARI]
  }

  async turnOn(): Promise<void> {
    if (this.server) return
    const { store, builtExtension, folder } = this.options
    const { safariPort, safariSecret } = store.current
    const server = createServer((_, response) => response.writeHead(404).end())
    this.server = server
    server.on('upgrade', (request, socket) => this.answer(request, socket as Socket))
    const port = await listenNear(server, safariPort, true)
    if (port === null || this.server !== server) {
      server.close()
      if (this.server === server) this.server = null
      return
    }
    const place = { port, secret: safariSecret || randomBytes(SECRET_BYTES).toString('base64url') }
    copyFolder(builtExtension, folder)
    const file = join(folder, 'connection.json')
    writeFileSync(file, JSON.stringify(place), { mode: 0o600 })
    chmodSync(file, 0o600)
    this.place = place
    await store.change({ safariPort: port, safariSecret: place.secret })
  }

  async turnOff(): Promise<void> {
    this.stop()
    rmSync(this.options.folder, { recursive: true, force: true })
    await this.options.store.change({ safariSecret: '' })
  }

  stop(): void {
    this.place = null
    this.server?.close()
    this.server = null
    for (const socket of this.sockets) socket.destroy()
  }

  private answer({ headers }: IncomingMessage, socket: Socket): void {
    socket.on('error', () => {})
    const { place } = this
    const key = headers['sec-websocket-key']
    const isOurs = place && headers.host === `127.0.0.1:${place.port}` && SAFARI_ORIGIN.test(headers.origin ?? '')
    if (!isOurs || !key || headers['sec-websocket-version'] !== '13') return void socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    this.sockets.add(socket)
    socket.on('close', () => this.sockets.delete(socket))
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`)
    this.meet(socket, place)
  }

  private meet(socket: Socket, place: SafariPlace): void {
    const appNonce = randomUUID()
    const tooSlow = setTimeout(() => socket.destroy(), PROOF_DEADLINE_MS)
    socket.on('close', () => clearTimeout(tooSlow))
    const outside = () => void socket.destroy()

    const check = async (message: unknown): Promise<void> => {
      receive = outside
      const { nonce, proof } = message as { nonce?: unknown; proof?: unknown }
      const nonces = { ...place, appNonce, extensionNonce: String(nonce) }
      if (!(await isProof({ ...nonces, side: 'extension' }, proof))) return outside()
      const answer = await prove({ ...nonces, side: 'app' })
      if (socket.destroyed) return
      clearTimeout(tooSlow)
      receive = hostGuest(socket, this.welcomeBrowser, textFrame)
      socket.write(textFrame({ proof: answer }))
    }
    let receive = (message: unknown): void => void check(message).catch(outside)

    const reader = new WebSocketReader({
      text: (words) => receive(JSON.parse(words)),
      ping: (body) => socket.write(pongFrame(body)),
      close: () => socket.end(closeFrame())
    })
    socket.on('data', (bytes: Buffer) => {
      try {
        reader.push(bytes)
      } catch {
        socket.destroy()
      }
    })
    socket.write(textFrame({ nonce: appNonce }))
  }

  private readonly welcomeBrowser: Welcome = (hello, leave) => {
    if (hello.role !== 'extension') throw new Error('Only the browser extension may use this.')
    return this.options.welcome(hello, leave)
  }
}
