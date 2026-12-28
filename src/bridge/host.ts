import { connect, type Socket } from 'node:net'
import { EXTENSION_ID } from '../shared/bridge'
import { frame, FrameReader } from './framing'
import { openCrumbs, readPlace } from './place'

const RETRY_MS = 1000
const LONGEST_COMMAND = 64

if (process.argv[2] !== `chrome-extension://${EXTENSION_ID}/`) process.exit(1)

let app: Socket | null = null
let wasOpen: boolean | null = null

function forward(to: NodeJS.WritableStream, body: Buffer): boolean {
  const header = Buffer.allocUnsafe(4)
  header.writeUInt32LE(body.length, 0)
  to.write(header)
  return to.write(body)
}

function report(isOpen: boolean): void {
  if (wasOpen !== isOpen) process.stdout.write(frame({ tell: 'app', with: { isOpen } }))
  wasOpen = isOpen
}

function join(): void {
  let place
  try {
    place = readPlace()
  } catch {
    report(false)
    return void setTimeout(join, RETRY_MS)
  }
  const socket = connect(place.socket)
  socket.on('connect', () => {
    app = socket
    report(true)
  })
  const answers = new FrameReader((body) => {
    if (forward(process.stdout, body)) return
    socket.pause()
    process.stdout.once('drain', () => socket.resume())
  })
  socket.on('data', (bytes: Buffer) => {
    try {
      answers.push(bytes)
    } catch {
      socket.destroy()
    }
  })
  socket.on('error', () => {})
  socket.on('close', () => {
    app = null
    report(false)
    setTimeout(join, RETRY_MS)
  })
}

const reader = new FrameReader((body) => {
  if (body.length < LONGEST_COMMAND && body.includes('"open-app"')) {
    if (!app) openCrumbs(readPlace())
    return
  }
  if (!app || forward(app, body)) return
  process.stdin.pause()
  const resume = () => process.stdin.resume()
  app.once('drain', resume)
  app.once('close', resume)
})

process.stdin.on('data', (bytes: Buffer) => reader.push(bytes))
process.stdin.on('end', () => process.exit(0))
process.stdout.on('error', () => process.exit(0))
join()
