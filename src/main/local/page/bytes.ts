export class RemoteFile {
  private constructor(
    private readonly address: string,
    readonly size: number
  ) {}

  static async open(address: string): Promise<RemoteFile> {
    const reply = await fetch(address, { headers: { range: 'bytes=0-0' } })
    const size = Number(reply.headers.get('content-range')?.split('/')[1])
    if (!size) throw new Error(unreadableSound)
    return new RemoteFile(address, size)
  }

  async read(from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
    const start = Math.max(0, Math.floor(from))
    const end = Math.min(this.size, Math.ceil(to))
    if (start >= end) return new Uint8Array(0)
    const reply = await fetch(this.address, { headers: { range: `bytes=${start}-${end - 1}` } })
    if (!reply.ok) throw new Error(unreadableSound)
    return new Uint8Array(await reply.arrayBuffer())
  }
}

export const unreadableSound = 'This sound could not be read.'

export function joined(...pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}

export function placeOf(wanted: readonly number[], bytes: Uint8Array, from = 0): number {
  for (let at = bytes.indexOf(wanted[0], from); at >= 0; at = bytes.indexOf(wanted[0], at + 1)) {
    if (wanted.every((value, offset) => bytes[at + offset] === value)) return at
  }
  return -1
}

export const lettersOf = (text: string) => Array.from(text, (letter) => letter.charCodeAt(0))
export const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
