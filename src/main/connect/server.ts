import { chmodSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { Line, type Handlers, type Hello } from '@shared/bridge'
import { frame, FrameReader } from '../../bridge/framing'

export interface Guest {
  handlers: Handlers
  greeting: unknown
  joined?(line: Line): void
  left?(): void
}

const isPipe = process.platform === 'win32'
const HELLO_DEADLINE_MS = 5000
const MOST_WAITING_BYTES = 32 * 1024 * 1024

export class BridgeServer {
  private server: Server | null = null
  private readonly sockets = new Set<Socket>()

  constructor(private readonly path: string, private readonly welcome: (hello: Hello, leave: () => void) => Guest) {}

  async start(): Promise<void> {
    if (!isPipe) rmSync(this.path, { force: true })
    const server = createServer((socket) => this.meet(socket))
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(this.path, () => {
        server.off('error', fail)
        done()
      })
    })
    if (!isPipe) chmodSync(this.path, 0o600)
    this.server = server
  }

  stop(): void {
    this.server?.close()
    this.server = null
    for (const socket of this.sockets) socket.destroy()
  }

  private meet(socket: Socket): void {
    this.sockets.add(socket)
    let guest: Guest | null = null
    const handlers: Handlers = {}
    const line = new Line({
      send: (message) => {
        if (socket.destroyed) return
        if (socket.writableLength > MOST_WAITING_BYTES) return void socket.destroy()
        socket.write(frame(message))
      }
    }, handlers)
    const tooSlow = setTimeout(() => socket.destroy(), HELLO_DEADLINE_MS)
    handlers['hello'] = (hello: Hello) => {
      clearTimeout(tooSlow)
      delete handlers['hello']
      guest = this.welcome(hello, () => socket.end())
      Object.assign(handlers, guest.handlers)
      const { joined } = guest
      if (joined) queueMicrotask(() => joined(line))
      return guest.greeting
    }
    const reader = new FrameReader((body) => line.receive(JSON.parse(body.toString())))
    socket.on('data', (bytes: Buffer) => {
      try {
        reader.push(bytes)
      } catch {
        socket.destroy()
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      clearTimeout(tooSlow)
      this.sockets.delete(socket)
      line.close()
      guest?.left?.()
    })
  }
}
