import { watch } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { basename, isAbsolute } from 'node:path'
import { EXTENSION_ID, FIREFOX_ID, HOST_NAME, type BridgePlace } from '../shared/bridge'
import { frame, FrameReader } from './framing'
import { openCrumbs, readPlace } from './place'

const NEWS_SETTLES_MS = 100
const SLOW_RETRY_MS = 30_000
const LONGEST_COMMAND = 64

function isOurExtension([caller = '', addon, ...more]: string[]): boolean {
  if (caller === `chrome-extension://${EXTENSION_ID}/`) return true
  return addon === FIREFOX_ID && !more.length && isAbsolute(caller) && basename(caller) === `${HOST_NAME}.json`
}

if (!isOurExtension(process.argv.slice(2))) process.exit(1)

let app: Socket | null = null
let joining: Socket | null = null
let retrying: NodeJS.Timeout | undefined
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

function placeUnlessOff(): BridgePlace | null {
  let place: BridgePlace
  try {
    place = readPlace()
  } catch {
    return null
  }
  if (!place.isExtensionOn) process.exit(0)
  return place
}

function join(): void {
  clearTimeout(retrying)
  const place = placeUnlessOff()
  if (!place) return report(false)
  if (joining) return
  const socket = connect(place.socket)
  joining = socket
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
    joining = null
    placeUnlessOff()
    report(false)
    soon(SLOW_RETRY_MS)
  })
}

function soon(ms: number): void {
  clearTimeout(retrying)
  retrying = setTimeout(join, ms)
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
watch(process.env['CRUMBS_BRIDGE'] ?? '', (_event, name) => {
  if (name === 'place.json') soon(NEWS_SETTLES_MS)
}).on('error', () => {})
join()
