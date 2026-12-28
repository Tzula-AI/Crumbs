export const LARGEST_FRAME = 8 * 1024 * 1024

export function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message))
  if (body.length > LARGEST_FRAME) throw new Error('This message is too large.')
  const framed = Buffer.allocUnsafe(4 + body.length)
  framed.writeUInt32LE(body.length, 0)
  body.copy(framed, 4)
  return framed
}

export class FrameReader {
  private parts: Buffer[] = []
  private held = 0

  constructor(private readonly onFrame: (body: Buffer) => void) {}

  push(bytes: Buffer): void {
    this.parts.push(bytes)
    this.held += bytes.length
    while (this.held >= 4) {
      const length = this.peekLength()
      if (length > LARGEST_FRAME) throw new Error('This message is too large.')
      if (this.held < 4 + length) return
      const whole = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.held)
      const rest = whole.subarray(4 + length)
      this.parts = rest.length ? [rest] : []
      this.held = rest.length
      this.onFrame(whole.subarray(4, 4 + length))
    }
  }

  private peekLength(): number {
    if (this.parts[0].length < 4) this.parts = [Buffer.concat(this.parts, this.held)]
    return this.parts[0].readUInt32LE(0)
  }
}
