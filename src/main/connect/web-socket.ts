import { createHash } from 'node:crypto'
import { LARGEST_FRAME } from '../../bridge/framing'

const ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const FINAL = 0x80
const MASKED = 0x80
const LARGEST_CONTROL = 125
const kinds = { more: 0, text: 1, close: 8, ping: 9, pong: 10 }

export const acceptKey = (key: string) => createHash('sha1').update(key + ACCEPT_GUID).digest('base64')

function webFrame(kind: keyof typeof kinds, body: Buffer): Buffer {
  const { length } = body
  const header = Buffer.allocUnsafe(length <= LARGEST_CONTROL ? 2 : length <= 0xffff ? 4 : 10)
  header[0] = FINAL | kinds[kind]
  if (length <= LARGEST_CONTROL) header[1] = length
  else if (length <= 0xffff) {
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  return Buffer.concat([header, body])
}

export const textFrame = (message: unknown) => webFrame('text', Buffer.from(JSON.stringify(message)))
export const closeFrame = () => webFrame('close', Buffer.alloc(0))
export const pongFrame = (body: Buffer) => webFrame('pong', body)

export interface WebSocketEvents {
  text(words: string): void
  ping(body: Buffer): void
  close(): void
}

export class WebSocketReader {
  private parts: Buffer[] = []
  private held = 0
  private needed = 2
  private message: Buffer[] = []
  private messageLength = 0

  constructor(private readonly events: WebSocketEvents) {}

  push(bytes: Buffer): void {
    this.parts.push(bytes)
    this.held += bytes.length
    while (this.held >= this.needed) {
      const whole = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.held)
      const end = this.read(whole)
      this.needed = end > whole.length ? end : 2
      const rest = end > whole.length ? whole : whole.subarray(end)
      this.parts = rest.length ? [rest] : []
      this.held = rest.length
    }
  }

  private read(whole: Buffer): number {
    const [first, second] = whole
    const kind = first & 0x0f
    const isFinal = (first & FINAL) !== 0
    const said = second & 0x7f
    const isControl = kind >= kinds.close
    if (first & 0x70 || !(second & MASKED) || (isControl && (!isFinal || said > LARGEST_CONTROL))) throw new Error('This is not a message.')
    const maskAt = said === 127 ? 10 : said === 126 ? 4 : 2
    if (whole.length < maskAt + 4) return maskAt + 4
    const length = said === 127 ? Number(whole.readBigUInt64BE(2)) : said === 126 ? whole.readUInt16BE(2) : said
    if (length + (isControl ? 0 : this.messageLength) > LARGEST_FRAME) throw new Error('This message is too large.')
    const start = maskAt + 4
    const end = start + length
    if (whole.length < end) return end
    const body = whole.subarray(start, end)
    for (let at = 0; at < length; at++) body[at] ^= whole[maskAt + (at & 3)]
    this.follow(kind, isFinal, body)
    return end
  }

  private follow(kind: number, isFinal: boolean, body: Buffer): void {
    if (kind === kinds.close) return this.events.close()
    if (kind === kinds.ping) return this.events.ping(body)
    if (kind === kinds.pong) return
    const isFirst = this.message.length === 0
    if (kind !== (isFirst ? kinds.text : kinds.more)) throw new Error('This is not a message.')
    this.message.push(body)
    this.messageLength += body.length
    if (!isFinal) return
    const words = isFirst ? body.toString() : Buffer.concat(this.message, this.messageLength).toString()
    this.message = []
    this.messageLength = 0
    this.events.text(words)
  }
}
