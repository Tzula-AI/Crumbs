import { crc32, deflateRawSync } from 'node:zlib'

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const MIDNIGHT_1980 = 0x00210000

export function packXpi(files) {
  const bodies = []
  const listing = []
  let offset = 0
  for (const { name, bytes } of files.toSorted((one, other) => (one.name < other.name ? -1 : 1))) {
    const path = Buffer.from(name)
    const packed = deflateRawSync(bytes, { level: 9 })
    const facts = Buffer.alloc(26)
    facts.writeUInt16LE(20, 0)
    facts.writeUInt16LE(8, 4)
    facts.writeUInt32LE(MIDNIGHT_1980, 6)
    facts.writeUInt32LE(crc32(bytes), 10)
    facts.writeUInt32LE(packed.length, 14)
    facts.writeUInt32LE(bytes.length, 18)
    facts.writeUInt16LE(path.length, 22)
    bodies.push(number32(LOCAL), facts, path, packed)
    const place = Buffer.alloc(14)
    place.writeUInt32LE(offset, 10)
    listing.push(number32(CENTRAL), Buffer.from([20, 0]), facts, place, path)
    offset += 4 + facts.length + path.length + packed.length
  }
  const directory = Buffer.concat(listing)
  const end = Buffer.alloc(18)
  end.writeUInt16LE(files.length, 4)
  end.writeUInt16LE(files.length, 6)
  end.writeUInt32LE(directory.length, 8)
  end.writeUInt32LE(offset, 12)
  return Buffer.concat([...bodies, directory, number32(END), end])
}

export function listXpi(bytes) {
  const end = bytes.lastIndexOf(number32(END))
  if (end < 0) throw new Error('This is not an .xpi file.')
  const found = new Map()
  let at = bytes.readUInt32LE(end + 16)
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left--) {
    if (bytes.readUInt32LE(at) !== CENTRAL) throw new Error('This .xpi file is damaged.')
    const [name, extra, comment] = [28, 30, 32].map((field) => bytes.readUInt16LE(at + field))
    found.set(bytes.toString('utf8', at + 46, at + 46 + name), bytes.readUInt32LE(at + 16))
    at += 46 + name + extra + comment
  }
  return found
}

export const isSigned = (entries) => ['META-INF/mozilla.rsa', 'META-INF/cose.sig'].some((name) => entries.has(name))

export function filesThatDiffer(signed, built) {
  return [...built].filter(([name, sum]) => name !== 'manifest.json' && signed.get(name) !== sum).map(([name]) => name)
}

function number32(value) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value)
  return bytes
}
