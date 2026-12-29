import { chmodSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { frame, FrameReader } from '../../bridge/framing'
import { hostGuest, type Welcome } from './guest-line'

const isPipe = process.platform === 'win32'

export class BridgeServer {
  private server: Server | null = null
  private readonly sockets = new Set<Socket>()

  constructor(private readonly path: string, private readonly welcome: Welcome) {}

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
    const receive = hostGuest(socket, this.welcome, frame)
    const reader = new FrameReader((body) => receive(JSON.parse(body.toString())))
    socket.on('data', (bytes: Buffer) => {
      try {
        reader.push(bytes)
      } catch {
        socket.destroy()
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => this.sockets.delete(socket))
  }
}
