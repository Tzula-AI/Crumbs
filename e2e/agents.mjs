import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright'
import { openPrivateDesktop } from './private-desktop.mjs'

const shots = join(import.meta.dirname, 'shots')
await mkdir(shots, { recursive: true })
const packaged = process.env.CRUMBS_APP
const appFolder = join(import.meta.dirname, '..')
const place = await mkdtemp(join(tmpdir(), 'crumbs-agents-'))
const userData = join(place, 'data')
const desktop = process.platform === 'linux' ? await openPrivateDesktop() : null
const env = { ...(desktop?.env ?? process.env), CRUMBS_USER_DATA: userData }
const launcher = join(userData, 'bridge', process.platform === 'win32' ? 'crumbs-agent.cmd' : 'crumbs-agent')
const agents = []

const until = async (what, check, tries = 150) => {
  for (; tries > 0; tries--) {
    const found = await check()
    if (found) return found
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}
const step = async (name, run) => {
  const started = performance.now()
  await run()
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}

const launch = () => {
  const args = process.platform === 'linux' ? ['--disable-gpu', '--password-store=basic', ...(process.env.CRUMBS_NO_SANDBOX ? ['--no-sandbox'] : [])] : []
  const options = { ...(packaged ? { executablePath: packaged, args } : { args: [...args, appFolder] }), env, timeout: 60_000 }
  if (process.platform !== 'darwin') return _electron.launch(options)
  return _electron.launch({ ...options, timeout: 20_000 }).catch(() => {
    console.log('    the test tool did not attach, starting again')
    return _electron.launch(options)
  })
}

const isLibraryShown = () => {
  if (!desktop) return false
  const windows = desktop.input('search', '--onlyvisible', '--name', '.').trim().split('\n').filter(Boolean)
  return windows.some((window) => desktop.input('getwindowgeometry', '--shell', window).includes('WIDTH=1280'))
}
const crumbsRunning = () => {
  if (process.platform === 'win32') return []
  const rows = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  return rows.filter((row) => row.includes('--agent-background') && row.includes(packaged ?? appFolder) && !row.includes('--type=') && !row.includes('/usr/bin/open')).map((row) => Number(row.trim().split(' ')[0]))
}

function connectAgent(name) {
  const child = process.platform === 'win32' ? spawn('cmd', ['/c', launcher], { env }) : spawn(launcher, [], { env })
  const waiting = new Map()
  let count = 0
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
  })
  const ask = (method, params = {}) => new Promise((done) => {
    waiting.set(++count, done)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: count, method, params })}\n`)
  })
  const agent = {
    child,
    start: () => ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1' } }),
    tools: async () => (await ask('tools/list')).result.tools.map((tool) => tool.name),
    async call(tool, args = {}) {
      const { result, error } = await ask('tools/call', { name: tool, arguments: args })
      if (error) throw new Error(error.message)
      const words = result.content.find(({ type }) => type === 'text')?.text ?? ''
      if (result.isError) throw new Error(words)
      return { ...JSON.parse(words), picture: result.content.find(({ type }) => type === 'image')?.data }
    }
  }
  agents.push(agent)
  return agent
}

let app = await launch()
const openLibrary = async () => until('the library', () => app.windows().find((window) => window.url().includes('library.html')))
let saved
try {
  const library = await openLibrary()
  await step('agents are refused until the person lets them in', async () => {
    await library.evaluate(() => window.crumbs.updateSettings({ agentAccess: 'organise' }))
    await until('the launcher', () => existsSync(launcher))
    const agent = connectAgent('claude-code')
    await agent.start()
    assert.ok(!(await agent.tools()).includes('capture'))
    await assert.rejects(agent.call('capture', { target: 'screen' }), /may not use/)
    await library.evaluate(() => window.crumbs.updateSettings({ agentCapture: true }))
    await until('the new tools', async () => (await agent.tools()).includes('capture'))
    await library.evaluate(async () => window.crumbs.save({ kind: 'text', text: 'A private thought about lamps', isPrivate: true }))
  })
  await app.close()

  const [claude, codex] = [connectAgent('claude-code'), connectAgent('codex')]
  await step('listing the tools leaves Crumbs closed', async () => {
    await Promise.all([claude.start(), codex.start()])
    assert.ok((await claude.tools()).includes('move_to_bin'))
    await sleep(2500)
    assert.deepEqual(crumbsRunning(), [])
  })

  await step('two agents at once start one Crumbs, without its window', async () => {
    const [first, second] = await Promise.all([
      claude.call('save', { text: 'Warm lamp on a wooden desk', title: 'Lamp study' }),
      codex.call('save', { url: 'https://example.invalid/chair', title: 'Chair' })
    ])
    saved = [first.id, second.id]
    await sleep(1500)
    if (process.platform !== 'win32') assert.equal(crumbsRunning().length, 1)
    const { items } = await claude.call('find', {})
    assert.deepEqual(items.map(({ id }) => id).sort(), [...saved].sort())
    assert.ok(!isLibraryShown(), 'the library window opened')
  })

  await step('an agent organises, bins and takes back what it did', async () => {
    const added = await claude.call('add_to_group', { kind: 'board', name: 'Desk', ids: saved, create: true })
    assert.deepEqual([added.created, added.count, added.group.name], [true, 2, 'Desk'])
    await claude.call('edit_items', { ids: [saved[0]], note: 'For the desk', add_tags: ['lamp'] })
    const lamp = await claude.call('get', { id: saved[0], waitMs: 500 })
    assert.deepEqual([lamp.noteByPerson, lamp.tags], ['For the desk', ['lamp']])
    const binned = await claude.call('move_to_bin', { ids: saved })
    assert.deepEqual((await codex.call('find', {})).items, [])
    await claude.call('undo', { changeId: binned.changeId })
    assert.equal((await codex.call('find', { board: 'Desk' })).items.length, 2)
  })

  await step('an agent takes a picture of the screen, which can be read as a file', async () => {
    const area = { x: 10, y: 20, width: 300, height: 200 }
    const { screenPermission } = await codex.call('status')
    if (!['granted', 'not-needed'].includes(screenPermission)) {
      await assert.rejects(codex.call('capture', { target: 'screen', area }), /Allow Crumbs to record the screen/)
      await codex.call('save', { text: 'No picture without permission', title: 'Corner' })
      return console.log(`    screen permission: ${screenPermission}`)
    }
    const picture = await codex.call('capture', { target: 'screen', area, title: 'Corner', board: 'Desk' })
    assert.deepEqual([picture.widthPx, picture.heightPx, picture.board], [300, 200, 'Desk'])
    assert.ok(picture.picture.length > 100)
    const { file } = await codex.call('get', { id: picture.id, original: true })
    assert.equal((await readFile(file)).subarray(1, 4).toString(), 'PNG')
    await assert.rejects(codex.call('capture', { target: 'screen', area: { ...area, x: 100_000 } }), /must fit/)
  })

  await step('a save that is under way when Crumbs quits is answered and kept once', async () => {
    const saving = claude.call('save', { image: (await readFile(join(appFolder, 'resources/icon.png'))).toString('base64'), title: 'Saved while quitting' })
    await sleep(15)
    for (const pid of crumbsRunning()) process.kill(pid)
    const answer = await saving.then(({ id }) => id, (error) => error.message)
    await until('Crumbs closed', () => !crumbsRunning().length)
    const found = (await claude.call('find', {})).items.filter(({ title }) => title === 'Saved while quitting')
    assert.equal(found.length, /^[0-9a-f-]{36}$/.test(answer) ? 1 : 0, answer)
    console.log(`    answered: ${answer}`)
  })

  await step('the person sees what agents did and can undo it', async () => {
    await claude.call('show')
    if (desktop) await until('the window', isLibraryShown)
    for (const pid of crumbsRunning()) process.kill(pid)
    await until('Crumbs closed', () => !crumbsRunning().length)
    app = await launch()
    const page = await openLibrary()
    const activity = await page.evaluate(() => window.crumbs.agentActivity())
    const corner = activity.find(({ text }) => text === 'Saved Corner')
    assert.equal(corner.agent, 'Codex')
    assert.ok(activity.some(({ agent, isUndone }) => agent === 'Claude Code' && isUndone))
    await page.evaluate((id) => window.crumbs.undoAgentChange(id), corner.id)
    assert.equal((await claude.call('find', { query: 'Corner' })).items.filter(({ title }) => title === 'Corner').length, 0)
    await page.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: true }))
    await page.evaluate(() => { location.hash = '#/?settings=1' })
    await page.reload()
    await page.getByText('What agents did').click()
    await page.getByText('Saved Corner').scrollIntoViewIfNeeded()
    await sleep(500)
    await page.screenshot({ path: join(shots, 'agents.png') })
  })

  await step('turning access off stops agents at once', async () => {
    const page = await openLibrary()
    await page.evaluate(() => window.crumbs.updateSettings({ agentAccess: 'off' }))
    await assert.rejects(claude.call('find', {}), /access is off/)
    await app.close()
    await assert.rejects(codex.call('find', {}), /access is off/)
    assert.deepEqual(crumbsRunning(), [])
  })
  console.log('All agent checks passed')
} finally {
  for (const { child } of agents) child.kill()
  for (const pid of crumbsRunning()) process.kill(pid)
  await app.close().catch(() => {})
  await desktop?.close()
  await rm(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
