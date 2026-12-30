import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { Line, NOT_OPEN, type AgentCapabilities, type BridgePlace } from '../shared/bridge'
import { frame, FrameReader } from './framing'
import { errorCodes, failure, McpServer, type AgentDesk } from './mcp'
import { openCrumbs, readPlace } from './place'
import { allowsTool, denied, failed, type ToolResult } from './tools'

const HELLO_DEADLINE_MS = 5000
const CALL_DEADLINE_MS = 60_000
const RETRY_MS = 2000
const CLOSED: ToolResult = failed(`${NOT_OPEN} Ask the person to open it, then try again.`)

const WAKE_MS = 20_000
const closed: AgentCapabilities = { access: 'closed', capture: false }
type Greeting = AgentCapabilities | AgentCapabilities['access']
let joining: Promise<Line | null> | null = null
let waking: Promise<Line | null> | null = null
let access = closed
let isInitialized = false

const send = (message: unknown) => void process.stdout.write(`${JSON.stringify(message)}\n`)

function place(): BridgePlace | null {
  try {
    return readPlace()
  } catch {
    return null
  }
}

function become(greeting: Greeting): void {
  const next = typeof greeting === 'string' ? { access: greeting, capture: false } : greeting
  if (next.access === access.access && next.capture === access.capture) return
  access = next
  if (isInitialized && next.access !== 'off') send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
}

function join(): Promise<Line | null> {
  if (joining) return joining
  const home = place()
  become(home?.agent ?? closed)
  if (!home?.socket) return Promise.resolve(null)
  joining = new Promise<Line | null>((done) => {
    let line: Line | null = null
    const socket = connect(home.socket)
    const reader = new FrameReader((body) => line?.receive(JSON.parse(body.toString())))
    socket.on('connect', () => {
      const opened = new Line({ send: (message) => void socket.write(frame(message)) }, { access: become })
      line = opened
      opened.ask<Greeting>('hello', { role: 'agent', version: 2 }, HELLO_DEADLINE_MS).then((given) => {
        become(given)
        done(opened)
      }, () => socket.destroy())
    })
    socket.on('data', (bytes: Buffer) => {
      try {
        reader.push(bytes)
      } catch {
        socket.destroy()
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      line?.close()
      joining = null
      become(place()?.agent ?? closed)
      done(null)
    })
  })
  return joining
}

async function wake(home: BridgePlace): Promise<Line | null> {
  const end = Date.now() + WAKE_MS
  openCrumbs(home, 'agent')
  let delay = 100
  while (Date.now() < end) {
    await sleep(Math.min(delay, end - Date.now()))
    const line = await join()
    if (line || !place()?.agent?.wake) return line
    delay = Math.min(delay * 2, 500)
  }
  return null
}

const desk: AgentDesk = {
  async access() {
    await join()
    return access
  },
  async call(tool, args, agent, _transport, signal) {
    const end = Date.now() + CALL_DEADLINE_MS
    let line = await join()
    if (!line) {
      const home = place()
      if (!home?.agent) return CLOSED
      if (!home.agent.wake) return failed(home.agent.reason || NOT_OPEN)
      if (!allowsTool(home.agent, tool)) return failed(denied(tool))
      signal?.throwIfAborted()
      waking ??= wake(home).finally(() => { waking = null })
      line = await waking
      if (!line) return failed(place()?.agent?.reason || 'Crumbs took too long to open. Ask the person to open Crumbs and try again.')
    }
    signal?.throwIfAborted()
    if (!allowsTool(access, tool)) return failed(denied(tool))
    try {
      return await line.ask<ToolResult>('call', { tool, args, agent }, Math.max(1, end - Date.now()))
    } catch (error) {
      if (error instanceof Error && (error.message === NOT_OPEN || error.message === 'This took too long.')) {
        return failed('Crumbs did not reply. The outcome is unknown. Look with find before trying again.')
      }
      throw error
    }
  }
}

const server = new McpServer(desk, { version: process.env['CRUMBS_VERSION'] ?? '0', announcesChanges: true })
const inFlight = new Map<unknown, AbortController>()
const running = new Set<Promise<void>>()

async function answer(text: string): Promise<void> {
  let message: { id?: unknown; method?: unknown; params?: { requestId?: unknown } } | null
  try {
    message = JSON.parse(text) as typeof message
  } catch {
    return send(failure(undefined, errorCodes.parse, 'This is not JSON.'))
  }
  if (message?.method === 'notifications/cancelled') return inFlight.get(message.params?.requestId)?.abort()
  if (message?.method === 'notifications/initialized') isInitialized = true
  const id = message?.id
  const controller = new AbortController()
  inFlight.set(id, controller)
  const reply = await server.answer(message, controller.signal)
  if (inFlight.get(id) !== controller) return
  inFlight.delete(id)
  if (!controller.signal.aborted && reply) send(reply)
}

const lines = createInterface({ input: process.stdin })
lines.on('line', (text) => {
  if (!text.trim()) return
  const work = answer(text).finally(() => running.delete(work))
  running.add(work)
})
lines.on('close', () => void Promise.allSettled([...running]).then(() => process.exit(0)))
process.stdout.on('error', () => process.exit(0))
setInterval(() => void join(), RETRY_MS).unref()
