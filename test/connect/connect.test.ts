import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect as dial } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Line, type BoardChoice } from '@shared/bridge'
import { frame, FrameReader } from '../../src/bridge/framing'
import { Connect } from '../../src/main/connect'
import type { BrowserActions } from '../../src/main/connect/browsers'
import type { Engine } from '../../src/main/engine/contract'
import { fakePng, testSpace, type TestSpace } from '../engine/helpers'

let space: TestSpace
let engine: Engine
let home: string
let connect: Connect

beforeEach(async () => {
  space = testSpace()
  engine = await space.open()
  home = mkdtempSync(join(tmpdir(), 'crumbs-connect-'))
  for (const folder of ['bridge', 'extension', 'firefox']) mkdirSync(join(home, folder))
  for (const file of ['bridge/host.cjs', 'bridge/agent.cjs', 'extension/manifest.json', 'firefox/crumbs.xpi']) writeFileSync(join(home, file), '')
  connect = new Connect({
    userData: join(home, 'data'), engine, builtBridge: join(home, 'bridge'), builtExtension: join(home, 'extension'), builtSafariExtension: join(home, 'extension'), hasSafari: true, builtFirefox: join(home, 'firefox'), version: '1', runtime: '/bin/true', homes: { main: join(home, 'config'), other: home },
    open: { command: '/bin/true', args: [], env: {} }, saveForAgent: (agent, input) => engine.saveForAgent(agent, input), smallPicture: async () => null, extensionChanged: () => {},
    desktop: { screenPermission: () => 'not-needed', original: async () => '', show: () => {}, capture: async () => fakePng(40, 30) },
    actions: { library: engine, coverOf: (id: string) => `cover of ${id}` } as unknown as BrowserActions
  })
})
afterEach(async () => {
  connect.stop()
  await space.cleanUp()
  rmSync(home, { recursive: true, force: true })
})

async function occupied(port: number) {
  const other = createServer((_, response) => response.end('mine')).listen(port, '127.0.0.1')
  await new Promise((done) => other.once('listening', done))
  return () => new Promise((done) => other.close(done))
}

test('the browser never gets a private cover or the name of a board with only private items', async () => {
  const save = (isPrivate: boolean) => engine.save({ kind: 'image', bytes: fakePng(40, 30), isPrivate })
  const [open, secret] = [await save(false), await save(true)]
  await engine.createBoard('Mixed', [open.id, secret.id])
  await engine.createBoard('Hidden', [secret.id])
  await engine.createBoard('Empty')
  await connect.start()
  await connect.setExtensionOn(true)
  const socket = dial(join(home, 'data/bridge/app.sock'))
  const line = new Line({ send: (message) => void socket.write(frame(message)) }, {})
  const reader = new FrameReader((body) => line.receive(JSON.parse(body.toString())))
  socket.on('data', (bytes: Buffer) => reader.push(bytes))
  await line.ask('hello', { role: 'extension', browser: 'Chromium', canReadPages: true })
  const boards = await line.ask<BoardChoice[]>('boards')
  expect(boards.map(({ name, cover }) => [name, cover])).toEqual([['Mixed', `cover of ${open.id}`], ['Empty', '']])
  socket.destroy()
})

test('an address agents already use is never swapped for another', async () => {
  await engine.updateSettings({ agentAccess: 'read' })
  await connect.start()
  const { http: { address } } = await connect.setAgentHttpOn(true)
  await connect.makeAgentToken()
  await connect.setAgentHttpOn(false)
  const release = await occupied(Number(new URL(address).port))
  try {
    const { http } = await connect.setAgentHttpOn(true)
    expect(http).toMatchObject({ isOn: true, address, hasToken: true, problem: expect.stringContaining('Another program') })
    const moved = (await connect.revokeAgentToken()).http
    expect(moved.problem).toBe('')
    expect(moved.address).not.toBe(address)
  } finally {
    await release()
  }
})

test('setup, access, capture, extension and update changes reach live and sleeping agents', async () => {
  await engine.updateSettings({ agentAccess: 'organise', hasFinishedSetup: false })
  await connect.start()
  const place = () => JSON.parse(readFileSync(join(home, 'data/bridge/place.json'), 'utf8')).agent
  expect(place()).toMatchObject({ access: 'organise', capture: false, wake: false, reason: expect.stringContaining('setup') })
  expect(connect.agentConnection().antigravityCommand).toContain('agy mcp add --type stdio crumbs ')
  const socket = dial(join(home, 'data/bridge/app.sock'))
  const received = Promise.withResolvers<unknown>()
  const line = new Line({ send: (message) => void socket.write(frame(message)) }, { access: received.resolve })
  const reader = new FrameReader((body) => line.receive(JSON.parse(body.toString())))
  socket.on('data', (bytes: Buffer) => reader.push(bytes))
  expect(await line.ask('hello', { role: 'agent', version: 2 })).toEqual({ access: 'organise', capture: false })
  await connect.accessChanged(await engine.updateSettings({ hasFinishedSetup: true, agentCapture: true }))
  expect(await received.promise).toEqual({ access: 'organise', capture: true })
  await connect.setExtensionOn(true)
  await connect.setExtensionOn(false)
  expect(place()).toEqual({ access: 'organise', capture: true, wake: true })
  connect.installing(true)
  expect(place()).toMatchObject({ wake: false, reason: expect.stringContaining('update') })
  expect(await line.ask('call', { tool: 'status', args: {}, agent: 'test' })).toMatchObject({ isError: true })
  connect.installing(false)
  expect(place().wake).toBe(true)
  await connect.accessChanged(await engine.updateSettings({ agentAccess: 'off' }))
  expect(place()).toMatchObject({ access: 'off', wake: false })
  socket.destroy()
})
