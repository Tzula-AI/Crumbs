import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { Line, NOT_OPEN } from '../shared/bridge'
import { frame, FrameReader } from './framing'
import { errorCodes, failure, McpServer, type AgentDesk } from './mcp'
import { readPlace } from './place'
import { failed, type AgentAccess, type ToolResult } from './tools'

const HELLO_DEADLINE_MS = 5000
const CALL_DEADLINE_MS = 60_000
const RETRY_MS = 2000
const CLOSED: ToolResult = failed(`${NOT_OPEN} Ask the person to open it, then try again.`)

let joining: Promise<Line | null> | null = null
let access: AgentAccess = 'closed'
let isInitialized = false

const send = (message: unknown) => void process.stdout.write(`${JSON.stringify(message)}\n`)

function become(next: AgentAccess): void {
  if (next === access) return
  access = next
  if (isInitialized && next !== 'off') send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
}

function join(): Promise<Line | null> {
  joining ??= new Promise<Line | null>((done) => {
    let line: Line | null = null
    let path = ''
    try {
      path = readPlace().socket
    } catch {
      joining = null
      return done(null)
    }
    const socket = connect(path)
    const reader = new FrameReader((body) => line?.receive(JSON.parse(body.toString())))
    socket.on('connect', () => {
      const opened = new Line({ send: (message) => void socket.write(frame(message)) }, { access: (next: AgentAccess) => become(next) })
      line = opened
      opened.ask<AgentAccess>('hello', { role: 'agent' }, HELLO_DEADLINE_MS).then((given) => {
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
      become('closed')
      done(null)
    })
  })
  return joining
}

const desk: AgentDesk = {
  async access() {
    await join()
    return access
  },
  async call(tool, args, agent) {
    const line = await join()
    return line ? line.ask<ToolResult>('call', { tool, args, agent }, CALL_DEADLINE_MS) : CLOSED
  }
}

const server = new McpServer(desk, { version: process.env['CRUMBS_VERSION'] ?? '0', announcesChanges: true })
const inFlight = new Set<unknown>()
const running = new Set<Promise<void>>()

async function answer(text: string): Promise<void> {
  let message: { id?: unknown; method?: unknown; params?: { requestId?: unknown } } | null
  try {
    message = JSON.parse(text) as typeof message
  } catch {
    return send(failure(undefined, errorCodes.parse, 'This is not JSON.'))
  }
  if (message?.method === 'notifications/cancelled') return void inFlight.delete(message.params?.requestId)
  if (message?.method === 'notifications/initialized') isInitialized = true
  const id = message?.id
  inFlight.add(id)
  const reply = await server.answer(message)
  if (inFlight.delete(id) && reply) send(reply)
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
