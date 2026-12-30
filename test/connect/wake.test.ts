import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { build } from 'vite'
import { BridgeServer } from '../../src/main/connect/server'
import type { BridgePlace } from '@shared/bridge'

let built: string
let dir: string
let starts: string
let socket: string
let child: ChildProcessWithoutNullStreams
let server: BridgeServer | undefined
let id = 0
const waiting = new Map<number, (value: string) => void>()
const rights = { access: 'read-and-save', capture: true } as const

beforeAll(async () => {
  built = mkdtempSync(join(tmpdir(), 'crumbs-agent-built-'))
  await build({
    configFile: false, logLevel: 'error', publicDir: false,
    build: { outDir: built, ssr: resolve('src/bridge/agent.ts'), rollupOptions: { output: { format: 'cjs', entryFileNames: 'agent.cjs' } } }
  })
})
afterAll(() => rmSync(built, { recursive: true, force: true }))

function announce(agent?: BridgePlace['agent']) {
  const script = join(dir, 'launch.cjs')
  writeFileSync(script, `require('node:fs').appendFileSync(${JSON.stringify(starts)}, process.argv.slice(2).join(' ') + '\\n')`)
  const place: BridgePlace = { socket, isExtensionOn: false, open: { command: process.execPath, args: [script], env: {} }, agent }
  writeFileSync(join(dir, 'place.json'), JSON.stringify(place))
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crumbs-wake-'))
  socket = join(dir, 'app.sock')
  starts = join(dir, 'starts')
  child = spawn(process.execPath, [join(built, 'agent.cjs')], { env: { ...process.env, CRUMBS_BRIDGE: dir } })
  createInterface({ input: child.stdout }).on('line', (line) => {
    const { id } = JSON.parse(line)
    waiting.get(id)?.(line)
    waiting.delete(id)
  })
})
afterEach(() => {
  server?.stop()
  server = undefined
  child.kill()
  waiting.clear()
  rmSync(dir, { recursive: true, force: true })
})

function ask(method: string, params = {}) {
  const number = ++id
  return new Promise<string>((done) => {
    waiting.set(number, done)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: number, method, params })}\n`)
  })
}
const call = (name: string, args = {}) => ask('tools/call', { name, arguments: args })
const launched = () => vi.waitFor(() => expect(readFileSync(starts, 'utf8')).toBe('--agent-background\n'), { timeout: 3000 })

test('passive requests and invalid or forbidden calls never launch; concurrent changes share one launch and each arrive once', async () => {
  expect(await call('find')).toContain('not open')
  announce()
  expect(await call('find')).toContain('not open')
  announce({ ...rights, wake: true })
  expect(await ask('initialize', { protocolVersion: '2025-06-18' })).toContain('serverInfo')
  expect(await ask('ping')).toContain('result')
  const names = JSON.parse(await ask('tools/list')).result.tools.map(({ name }: { name: string }) => name)
  expect(names).toContain('capture')
  expect(names).not.toContain('edit_items')
  expect(await call('edit_items', { ids: ['one'], title: 'no' })).toContain('may not use')
  expect(await call('save', { text: 42 })).toContain('text')
  expect(await call('save', { text: 'one', extra: false })).toContain('Unknown field')
  expect(await call('capture', { target: 'window', area: { x: 0, y: 0, width: 1, height: 1 } })).toContain('screen')
  expect(existsSync(starts)).toBe(false)
  const results = Promise.all([call('save', { text: 'one' }), call('save', { text: 'two' })])
  await launched()
  const received: string[] = []
  server = new BridgeServer(socket, () => ({ greeting: rights, handlers: {
    call: ({ args }: { args: { text: string } }) => {
      received.push(args.text)
      return { content: [{ type: 'text', text: args.text }] }
    }
  } }))
  await server.start()
  expect((await results).map((line) => JSON.parse(line).result.content[0].text)).toEqual(['one', 'two'])
  expect(received.sort()).toEqual(['one', 'two'])
  expect(readFileSync(starts, 'utf8')).toBe('--agent-background\n')
})

test('setup and installation refuse wake with their reasons', async () => {
  for (const reason of ['Finish setup.', 'An update is installing.']) {
    announce({ ...rights, wake: false, reason })
    expect(await call('status')).toContain(reason)
  }
  expect(existsSync(starts)).toBe(false)
})

test('a broken connection after dispatch never retries a change', async () => {
  announce({ ...rights, wake: true })
  let count = 0
  server = new BridgeServer(socket, () => ({ greeting: 'read-and-save', handlers: { call: () => {
    count++
    server?.stop()
  } } }))
  await server.start()
  expect(await call('save', { text: 'once' })).toContain('outcome is unknown')
  expect(count).toBe(1)
  expect(existsSync(starts)).toBe(false)
})

test('a cancelled request waiting for startup is not sent', async () => {
  announce({ ...rights, wake: true })
  void call('save', { text: 'cancelled' })
  await launched()
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } })}\n`)
  const received: string[] = []
  server = new BridgeServer(socket, () => ({ greeting: rights, handlers: {
    call: ({ tool }: { tool: string }) => { received.push(tool); return { content: [] } }
  } }))
  await server.start()
  await call('status')
  expect(received).toEqual(['status'])
})

test('an unreachable socket gives a plain timeout without relaunching', async () => {
  announce({ ...rights, wake: true })
  expect(await call('status')).toContain('too long to open')
  expect(readFileSync(starts, 'utf8')).toBe('--agent-background\n')
}, 30000)
