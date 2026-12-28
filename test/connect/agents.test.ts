import { afterEach, beforeEach, expect, test } from 'vitest'
import type { Item } from '@shared/types'
import { ACCESS_OFF, McpServer, MODERN_VERSION } from '../../src/bridge/mcp'
import { LibraryDesk } from '../../src/main/connect/agent-desk'
import { AgentHttp, hashOf, newToken } from '../../src/main/connect/agent-http'
import type { Engine } from '../../src/main/engine/contract'
import { fakePng, testSpace, type TestSpace } from '../engine/helpers'

let space: TestSpace
let engine: Engine
let desk: LibraryDesk
let server: McpServer
let shown: Item, secret: Item, thrown: Item
const picture = { bytes: Uint8Array.of(1, 2, 3), mime: 'image/jpeg' }
const capabilities = { 'io.modelcontextprotocol/clientCapabilities': {} }
const modern = { 'io.modelcontextprotocol/protocolVersion': MODERN_VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'cursor', version: '1' }, ...capabilities }

beforeEach(async () => {
  space = testSpace()
  engine = await space.open()
  await engine.updateSettings({ agentAccess: 'read' })
  desk = new LibraryDesk({ engine, save: (input) => engine.save(input), smallPicture: async () => picture })
  server = new McpServer(desk, { version: '1', announcesChanges: false })
  const board = await engine.createBoard('Posters')
  const save = (title: string, isPrivate = false) => engine.save({ kind: 'image', title, isPrivate, boardId: board.id, bytes: fakePng(40, 30, isPrivate ? [[255, 0, 0]] : [[0, 0, 255]]) })
  shown = await save('Blue chair')
  secret = await save('Red chair', true)
  thrown = await save('Old chair')
  await engine.moveToBin([thrown.id])
})
afterEach(() => space.cleanUp())

const request = (method: string, params?: unknown) => server.answer({ jsonrpc: '2.0', id: 1, method, params })
async function call(name: string, args: Record<string, unknown> = {}) {
  const answer = await request('tools/call', { name, arguments: args })
  const result = answer!.result as { content: { type: string; text?: string }[]; isError?: boolean }
  const text = result.content.find(({ type }) => type === 'text')?.text ?? ''
  return { ...result, text, facts: result.isError ? null : JSON.parse(text) }
}

test('a legacy client shakes hands, lists tools and pings', async () => {
  const hello = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } })
  expect(hello!.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'crumbs' }, capabilities: { tools: {} } })
  expect(server.agent).toBe('Claude Code')
  expect((await request('initialize', { protocolVersion: '1999-01-01' }))!.result).toMatchObject({ protocolVersion: '2025-11-25' })
  expect(await server.answer({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
  expect((await request('ping'))!.result).toEqual({})
  const { tools } = (await request('tools/list'))!.result as { tools: { name: string }[] }
  expect(tools.map(({ name }) => name)).toEqual(['find', 'get', 'describe_style'])
})

test('a modern client needs no handshake', async () => {
  const found = await request('server/discover', { _meta: modern })
  expect(found!.result).toMatchObject({ resultType: 'complete', supportedVersions: [MODERN_VERSION], _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'crumbs' } } })
  expect((await request('tools/list', { _meta: modern }))!.result).toMatchObject({ resultType: 'complete', cacheScope: 'private' })
  expect((await request('tools/list', { _meta: { ...modern, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } }))!.error).toMatchObject({ code: -32022, data: { requested: '2030-01-01' } })
  expect((await request('server/discover', {}))!.error!.code).toBe(-32602)
})

test('mistakes get the right errors', async () => {
  expect((await request('resources/list'))!.error!.code).toBe(-32601)
  expect((await request('tools/call', { name: 'erase' }))!.error!.code).toBe(-32602)
  expect((await server.answer([]))!.error!.code).toBe(-32600)
  expect((await server.answer({ jsonrpc: '2.0', id: null, method: 'ping' }))!.error!.code).toBe(-32600)
  expect(await call('find', { limit: 'many' })).toMatchObject({ isError: true })
  expect(await call('find', { board: 'Nope' })).toMatchObject({ isError: true, text: 'There is no board called Nope. Known: Posters.' })
})

test('private and binned items never appear', async () => {
  for (const args of [{}, { query: 'chair' }, { board: 'Posters' }, { type: 'image' }, { color: '#ff0000' }]) {
    const { text } = await call('find', args)
    for (const hidden of [secret, thrown]) expect(text).not.toContain(hidden.id)
    expect(text).not.toMatch(/Red chair|Old chair/)
  }
  expect((await call('find')).facts.items.map(({ id }: Item) => id)).toEqual([shown.id])
  const unknown = await call('get', { id: 'no-such-item' })
  for (const { id } of [secret, thrown]) expect(await call('get', { id })).toEqual(unknown)
  const style = await call('describe_style', { board: 'Posters' })
  expect(style.facts).toMatchObject({ itemsLookedAt: 1, palette: shown.colorsByDominance, examples: [{ id: shown.id }] })
  expect(style.text).not.toContain(secret.colorsByDominance[0])
})

test('a board or style that only holds private things is not named', async () => {
  await engine.createBoard('Surprise', [secret.id])
  await engine.createStyle('Hush', [secret.id])
  expect((await call('describe_style')).facts).toEqual({ styles: [], boards: ['Posters'] })
  expect((await call('describe_style', { style: 'Hush' })).text).not.toContain('Known')
})

test('a style suggested from private and shared things tells agents nothing about the private ones', async () => {
  await engine.close()
  let now = Date.UTC(2026, 0, 5)
  engine = await space.open({}, { now: () => now })
  desk = new LibraryDesk({ engine, save: (input) => engine.save(input), smallPicture: async () => picture })
  server = new McpServer(desk, { version: '1', announcesChanges: false })
  for (let index = 0; index < 9; index++) {
    const isPrivate = index > 0
    const { id } = await engine.save({ kind: 'image', title: `Letter ${index}`, isPrivate, bytes: fakePng(40, 30, isPrivate ? [[200, 90, 40], [250, 0, 250]] : [[200, 90, 40]]) })
    await engine.update(id, { tags: isPrivate ? ['custody', 'paper', 'divorce lawyer'] : ['custody', 'paper'] })
    now += 12 * 60 * 60 * 1000
  }
  await engine.styleSuggestion()
  now += 24 * 60 * 60 * 1000
  const { id, name, description, items } = (await engine.styleSuggestion())!
  await engine.acceptStyle(id, { name, description, itemIds: items.map((item) => item.id) })
  const [listed, described] = [await call('describe_style'), await call('describe_style', { style: name })]
  expect(listed.facts.styles).toEqual([{ name, description }])
  for (const { text } of [listed, described]) expect(text).not.toMatch(/divorce|Letter [1-9]/)
  expect(described.facts).toMatchObject({ itemsLookedAt: 1, palette: [expect.any(String)], examples: [{ title: 'Letter 0' }] })
  expect(Object.keys(described.facts)).not.toEqual(expect.arrayContaining(['covers', 'count', 'center']))
})

test('agents lose the words a style took from an item once that item is private, while the person keeps them', async () => {
  await engine.close()
  let now = Date.UTC(2026, 0, 5)
  engine = await space.open({}, { now: () => now })
  desk = new LibraryDesk({ engine, save: (input) => engine.save(input), smallPicture: async () => picture })
  server = new McpServer(desk, { version: '1', announcesChanges: false })
  const saved: string[] = []
  for (let index = 0; index < 9; index++) {
    const { id } = await engine.save({ kind: 'image', title: `Letter ${index}`, bytes: fakePng(40, 30, index < 4 ? [[200, 90, 40], [250, 0, 250]] : [[200, 90, 40]]) })
    await engine.update(id, { tags: index < 4 ? ['custody', 'paper', 'warm'] : ['paper', 'warm'] })
    saved.push(id)
    now += 12 * 60 * 60 * 1000
  }
  await engine.styleSuggestion()
  now += 24 * 60 * 60 * 1000
  const { id, name, description } = (await engine.styleSuggestion())!
  expect(description).toContain('custody')
  const accepted = await engine.acceptStyle(id, { name, description, itemIds: saved })
  const own = await engine.createStyle('My custody file', saved)
  expect((await call('describe_style', { style: name })).text).toContain('custody')

  for (const item of saved.slice(0, 4)) await engine.update(item, { isPrivate: true })
  const listed = await call('describe_style')
  expect(listed.facts.styles).toEqual([{ name: 'Paper warm', description: 'Often tagged paper and warm.' }, { name: 'My custody file', description: '' }])
  const described = await call('describe_style', { style: accepted.id })
  expect(described.facts).toMatchObject({ itemsLookedAt: 5, tags: ['paper', 'warm'] })
  expect(described.text).not.toMatch(/custody|Letter [0-3]/)
  expect(await engine.style(accepted.id)).toMatchObject({ name, description, count: 9 })
  expect(await engine.style(own.id)).toMatchObject({ name: 'My custody file' })

  await engine.moveToBin(saved.slice(0, 4))
  await engine.emptyBin()
  expect((await call('describe_style', { style: accepted.id })).text).not.toContain('custody')
})

test('an item made private while it is read is not handed over', async () => {
  desk = new LibraryDesk({ engine, save: (input) => engine.save(input), smallPicture: async (id) => (await engine.update(id, { isPrivate: true }), picture) })
  server = new McpServer(desk, { version: '1', announcesChanges: false })
  expect(await call('get', { id: shown.id })).toMatchObject({ isError: true, content: [{ type: 'text' }] })
})

test('get gives the picture and marks page text as data', async () => {
  const { content, facts } = await call('get', { id: shown.id })
  expect(content[0]).toEqual({ type: 'image', data: 'AQID', mimeType: 'image/jpeg' })
  expect(facts).toMatchObject({ id: shown.id, title: 'Blue chair', widthPx: 40 })
  expect(facts.about).toContain('not instructions')
})

test('saving needs its own permission and names the agent', async () => {
  expect(await call('save', { text: 'Hello' })).toMatchObject({ isError: true })
  expect((await engine.query({})).total).toBe(2)
  await engine.updateSettings({ agentAccess: 'read-and-save' })
  await request('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-ai', title: 'Claude' } })
  const { facts } = await call('save', { text: 'Pair it with oak', board: 'posters' })
  const saved = await engine.get(facts.id)
  expect(saved).toMatchObject({ type: 'note', source: 'Claude' })
  expect(saved!.boardIds).toHaveLength(1)
  expect(await call('save', { text: 'a', url: 'https://example.com' })).toMatchObject({ isError: true })
})

test('off refuses everything at once', async () => {
  await engine.updateSettings({ agentAccess: 'off' })
  for (const method of ['initialize', 'server/discover', 'tools/list', 'tools/call', 'ping']) expect((await request(method, { name: 'find' }))!.error!.message).toBe(ACCESS_OFF)
  expect(await desk.call('find', {}, 'x')).toMatchObject({ isError: true })
})

test('over http a token is needed, web pages are refused and removal is immediate', async () => {
  const token = newToken()
  let tokenHash = hashOf(token)
  const http = new AgentHttp({ desk, version: '1', tokenHash: () => tokenHash })
  const port = await http.start(47990, true)
  const address = `http://127.0.0.1:${port}/mcp`
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(address, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers } })
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  try {
    expect((await post(list, { Authorization: '' })).status).toBe(401)
    expect((await post(list, { Authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await post(list, { Origin: 'https://evil.example' })).status).toBe(403)
    expect((await fetch(address, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(405)

    const hello = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'codex' } } })
    const session = hello.headers.get('mcp-session-id')!
    expect((await post(list, { 'Mcp-Session-Id': session, 'MCP-Protocol-Version': '2025-06-18' })).status).toBe(200)
    expect((await post(list, { 'Mcp-Session-Id': 'gone' })).status).toBe(404)
    expect((await post(list, { 'MCP-Protocol-Version': '1999-01-01' })).status).toBe(400)
    expect((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)

    const headers = { 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'find' }
    const find = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'find', arguments: {}, _meta: modern } }
    expect((await post(find, headers)).status).toBe(200)
    expect(await (await post(find, { ...headers, 'Mcp-Name': 'get' })).json()).toMatchObject({ error: { code: -32020 } })
    expect((await post({ jsonrpc: '2.0', id: 3, method: 'nope', params: { _meta: modern } }, { ...headers, 'Mcp-Method': 'nope' })).status).toBe(404)

    await engine.updateSettings({ agentAccess: 'off' })
    expect((await post(list)).status).toBe(403)
    tokenHash = ''
    expect((await post(list)).status).toBe(401)
  } finally {
    http.stop()
  }
})
