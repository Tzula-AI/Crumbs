import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { CHUNK_BYTES, Line } from '@shared/bridge'
import { frame, FrameReader, LARGEST_FRAME } from '../../src/bridge/framing'
import { BridgeServer } from '../../src/main/connect/server'
import { emptyIncoming, Uploads } from '../../src/main/connect/uploads'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'crumbs-bridge-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('messages survive being cut anywhere and arriving together', () => {
  const messages = [{ text: 'é'.repeat(300) }, { ok: true }, { list: [1, 2, 3] }]
  const bytes = Buffer.concat(messages.map(frame))
  for (const step of [1, 3, 7, 500, bytes.length]) {
    const read: unknown[] = []
    const reader = new FrameReader((body) => read.push(JSON.parse(body.toString())))
    for (let at = 0; at < bytes.length; at += step) reader.push(bytes.subarray(at, at + step))
    expect(read).toEqual(messages)
  }
})

test('a frame that claims to be huge is refused before it is held', () => {
  const header = Buffer.alloc(4)
  header.writeUInt32LE(LARGEST_FRAME + 1)
  expect(() => new FrameReader(() => {}).push(header)).toThrow()
  expect(() => frame('x'.repeat(LARGEST_FRAME))).toThrow()
})

test('both ends of a line ask each other, and a closed line fails what waits', async () => {
  const left: Line = new Line({ send: (message) => right.receive(structuredClone(message)) }, { double: (value: number) => value * 2 })
  const right: Line = new Line({ send: (message) => left.receive(structuredClone(message)) }, {
    fail: () => { throw new Error('No.') },
    never: () => new Promise(() => {})
  })
  expect(await right.ask('double', 4)).toBe(8)
  await expect(left.ask('fail')).rejects.toThrow('No.')
  await expect(left.ask('constructor')).rejects.toThrow('different versions')
  const waiting = left.ask('never')
  left.close()
  await expect(waiting).rejects.toThrow('not open')
})

test('only the user can reach the socket, and nothing answers before hello', async () => {
  const path = join(dir, 'app.sock')
  const server = new BridgeServer(path, () => ({ greeting: 'welcome', handlers: { secret: () => 42 } }))
  await server.start()
  expect(statSync(path).mode & 0o777).toBe(0o600)
  const socket = connect(path)
  const line = new Line({ send: (message) => void socket.write(frame(message)) }, {})
  const reader = new FrameReader((body) => line.receive(JSON.parse(body.toString())))
  socket.on('data', (bytes: Buffer) => reader.push(bytes))
  await expect(line.ask('secret')).rejects.toThrow()
  expect(await line.ask('hello', { role: 'agent' })).toBe('welcome')
  expect(await line.ask('secret')).toBe(42)
  await expect(line.ask('hello', { role: 'agent' })).rejects.toThrow()
  const closed = new Promise((done) => socket.once('close', done))
  server.stop()
  await closed
})

test('large files arrive in bounded pieces and leave nothing behind', async () => {
  const incoming = join(dir, 'incoming')
  emptyIncoming(incoming)
  const uploads = new Uploads(incoming)
  const bytes = Buffer.alloc(CHUNK_BYTES * 2 + 17, 7)
  const file = await uploads.start()
  for (let at = 0; at < bytes.length; at += CHUNK_BYTES) await uploads.add({ file, data: bytes.subarray(at, at + CHUNK_BYTES).toString('base64') })
  expect(Buffer.from(await uploads.take(file)).equals(bytes)).toBe(true)
  await expect(uploads.take(file)).rejects.toThrow()
  const patched = await uploads.start()
  for (const [text, at] of [['????file', undefined], ['mdat', 0], ['!', 8]] as const) await uploads.add({ file: patched, data: Buffer.from(text).toString('base64'), at })
  for (const at of [-1, 10, 0.5, Number.NaN]) await expect(uploads.add({ file: patched, data: 'AA==', at })).rejects.toThrow('out of place')
  expect(Buffer.from(await uploads.take(patched)).toString()).toBe('mdatfile!')
  const second = await uploads.start()
  await expect(uploads.add({ file: second, data: Buffer.alloc(CHUNK_BYTES + 1).toString('base64') })).rejects.toThrow('too large')
  await expect(uploads.add({ file: '../../escape', data: '' })).rejects.toThrow()
  await uploads.dropAll()
  expect(readdirSync(incoming)).toEqual([])
})
