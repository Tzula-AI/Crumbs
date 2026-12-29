import type { Socket } from 'node:net'
import { Line, type Handlers, type Hello } from '@shared/bridge'

export interface Guest {
  handlers: Handlers
  greeting: unknown
  joined?(line: Line): void
  left?(): void
}

export type Welcome = (hello: Hello, leave: () => void) => Guest

const HELLO_DEADLINE_MS = 5000
const MOST_WAITING_BYTES = 32 * 1024 * 1024

export function hostGuest(socket: Socket, welcome: Welcome, pack: (message: unknown) => Buffer): (message: unknown) => void {
  let guest: Guest | null = null
  const handlers: Handlers = {}
  const line = new Line({
    send: (message) => {
      if (socket.destroyed) return
      if (socket.writableLength > MOST_WAITING_BYTES) return void socket.destroy()
      socket.write(pack(message))
    }
  }, handlers)
  const tooSlow = setTimeout(() => socket.destroy(), HELLO_DEADLINE_MS)
  handlers['hello'] = (hello: Hello) => {
    clearTimeout(tooSlow)
    delete handlers['hello']
    guest = welcome(hello, () => socket.end())
    Object.assign(handlers, guest.handlers)
    const { joined } = guest
    if (joined) queueMicrotask(() => joined(line))
    return guest.greeting
  }
  socket.on('close', () => {
    clearTimeout(tooSlow)
    line.close()
    guest?.left?.()
  })
  return (message) => line.receive(message)
}
