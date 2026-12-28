import { readFile } from 'node:fs/promises'
import { createConnection, type Socket } from 'node:net'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'

const REPLY_HEADER = 32
const CONNECT_TIMEOUT_MS = 1500
const COOKIE = 'MIT-MAGIC-COOKIE-1'

export interface Reply {
  detail: number
  header: Buffer
  body: Buffer
}

interface Waiting {
  done(reply: Reply): void
  fail(error: Error): void
}

const padded = (length: number) => (length + 3) & ~3

export function parseDisplay(display: string): { host: string; number: number } | null {
  const match = /^(.*):(\d+)(?:\.\d+)?$/.exec(display)
  return match ? { host: match[1], number: Number(match[2]) } : null
}

export function findCookie(file: Buffer, displayNumber: number, host: string): Buffer | null {
  let at = 0
  const next = () => {
    const length = file.readUInt16BE(at)
    const value = file.subarray(at + 2, at + 2 + length)
    at += 2 + length
    return value
  }
  while (at + 2 < file.length) {
    const family = file.readUInt16BE(at)
    at += 2
    const [address, number, name, data] = [next(), next(), next(), next()]
    const isForDisplay = !number.length || number.toString() === String(displayNumber)
    const isForHost = family === 0xffff || address.toString() === host
    if (isForDisplay && isForHost && name.toString() === COOKIE) return Buffer.from(data)
  }
  return null
}

export class X11Connection {
  private waiting: Waiting[] = []
  private header = Buffer.alloc(REPLY_HEADER)
  private headerFilled = 0
  private body: Buffer | null = null
  private bodyFilled = 0
  private atoms = new Map<string, Promise<number>>()
  isOpen = true

  private constructor(private socket: Socket, readonly root: number, leftover: Buffer) {
    socket.on('data', (chunk) => {
      if (typeof chunk !== 'string') this.read(chunk)
    })
    socket.on('close', () => this.abandon())
    socket.on('error', () => this.abandon())
    if (leftover.length) this.read(leftover)
  }

  static async open(display: string): Promise<X11Connection> {
    const target = parseDisplay(display)
    if (!target) throw new Error('No display')
    const authorityFile = process.env['XAUTHORITY'] || join(homedir(), '.Xauthority')
    const authority = await readFile(authorityFile).catch(() => Buffer.alloc(0))
    const cookie = findCookie(authority, target.number, hostname())
    const socket = target.host && target.host !== 'unix'
      ? createConnection(6000 + target.number, target.host)
      : createConnection(`/tmp/.X11-unix/X${target.number}`)
    socket.setTimeout(CONNECT_TIMEOUT_MS)
    const setup = await new Promise<Buffer>((done, fail) => {
      let received: Buffer = Buffer.alloc(0)
      const onData = (chunk: Buffer | string) => {
        if (typeof chunk === 'string') return
        received = Buffer.concat([received, chunk])
        if (received.length < 8 || received.length < 8 + received.readUInt16LE(6) * 4) return
        socket.off('data', onData)
        done(received)
      }
      socket.on('data', onData)
      socket.once('error', fail)
      socket.once('timeout', () => fail(new Error('The display did not answer')))
      socket.once('connect', () => socket.write(greeting(cookie)))
    }).catch((error: unknown) => {
      socket.destroy()
      throw error
    })
    if (setup[0] !== 1) {
      socket.destroy()
      throw new Error('The display refused the connection')
    }
    socket.setTimeout(0)
    socket.unref()
    const vendorLength = setup.readUInt16LE(24)
    const formatCount = setup[29]
    const root = setup.readUInt32LE(40 + padded(vendorLength) + formatCount * 8)
    return new X11Connection(socket, root, setup.subarray(8 + setup.readUInt16LE(6) * 4))
  }

  request(opcode: number, detail: number, payload: Buffer): Promise<Reply> {
    if (!this.isOpen) return Promise.reject(new Error('The display connection is closed'))
    return new Promise((done, fail) => {
      this.waiting.push({ done, fail })
      this.socket.ref()
      this.send(opcode, detail, payload)
    })
  }

  send(opcode: number, detail: number, payload: Buffer): void {
    const packet = Buffer.alloc(4 + payload.length)
    packet[0] = opcode
    packet[1] = detail
    packet.writeUInt16LE(packet.length / 4, 2)
    payload.copy(packet, 4)
    this.socket.write(packet)
  }

  atom(name: string): Promise<number> {
    let found = this.atoms.get(name)
    if (!found) {
      const payload = Buffer.alloc(4 + padded(name.length))
      payload.writeUInt16LE(name.length, 0)
      payload.write(name, 4, 'latin1')
      found = this.request(16, 0, payload).then(({ header }) => header.readUInt32LE(8))
      this.atoms.set(name, found)
    }
    return found
  }

  close(): void {
    this.socket.destroy()
    this.abandon()
  }

  private abandon(): void {
    this.isOpen = false
    const left = this.waiting
    this.waiting = []
    for (const { fail } of left) fail(new Error('The display connection is closed'))
  }

  private read(chunk: Buffer): void {
    let at = 0
    while (at < chunk.length) {
      if (!this.body) {
        const taken = chunk.copy(this.header, this.headerFilled, at, at + REPLY_HEADER - this.headerFilled)
        at += taken
        this.headerFilled += taken
        if (this.headerFilled < REPLY_HEADER) return
        const isGenericEvent = (this.header[0] & 127) === 35
        const length = this.header[0] === 1 || isGenericEvent ? this.header.readUInt32LE(4) * 4 : 0
        this.body = Buffer.allocUnsafeSlow(length)
        this.bodyFilled = 0
      }
      const taken = chunk.copy(this.body, this.bodyFilled, at)
      at += taken
      this.bodyFilled += taken
      if (this.bodyFilled < this.body.length) return
      this.finish(Buffer.from(this.header), this.body)
      this.body = null
      this.headerFilled = 0
    }
  }

  private finish(header: Buffer, body: Buffer): void {
    if (header[0] > 1) return
    const waiting = this.waiting.shift()
    if (!this.waiting.length) this.socket.unref()
    if (header[0] === 0) waiting?.fail(new Error(`The display answered with error ${header[1]}`))
    else waiting?.done({ detail: header[1], header, body })
  }
}

function greeting(cookie: Buffer | null): Buffer {
  const name = cookie ? COOKIE : ''
  const packet = Buffer.alloc(12 + padded(name.length) + padded(cookie?.length ?? 0))
  packet[0] = 0x6c
  packet.writeUInt16LE(11, 2)
  packet.writeUInt16LE(name.length, 6)
  packet.writeUInt16LE(cookie?.length ?? 0, 8)
  packet.write(name, 12, 'latin1')
  cookie?.copy(packet, 12 + padded(name.length))
  return packet
}
