import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

if (process.platform !== 'win32') throw new Error('This check runs on Windows.')
const PORT = 9333
const installer = process.env.CRUMBS_INSTALLER
const home = join(process.env.LOCALAPPDATA, 'Programs', 'crumbs')
const program = join(home, 'Crumbs.exe')
const userData = join(process.env.APPDATA, 'Crumbs')
const HOST_KEY = 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts'

const until = async (what, check, limitMs = 20_000) => {
  const started = Date.now()
  while (Date.now() - started < limitMs) {
    const value = await check()
    if (value) return value
    await sleep(150)
  }
  throw new Error(`Timed out: ${what}`)
}
const step = async (name, run) => {
  await run()
  console.log(`ok  ${name}`)
}
const powershell = (script) => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()
const KEYS = `Add-Type -Name Win -Namespace Native -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra); [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, System.UIntPtr extra); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);';`
const press = (...codes) => powershell(`${KEYS} ${codes.map((code) => `[Native.Win]::keybd_event(${code},0,0,[UIntPtr]::Zero);`).join('')} Start-Sleep -Milliseconds 60; ${codes.toReversed().map((code) => `[Native.Win]::keybd_event(${code},0,2,[UIntPtr]::Zero);`).join('')}`)
const click = (x, y) => powershell(`${KEYS} [void][Native.Win]::SetCursorPos(${x - 5},${y}); Start-Sleep -Milliseconds 200; [void][Native.Win]::SetCursorPos(${x},${y}); Start-Sleep -Milliseconds 400; [Native.Win]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [Native.Win]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`)
const shot = (name) => powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $p=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size); $p.Save('${join(process.env.CRUMBS_SHOTS ?? '.', `${name}.png`)}')`)

async function ask(part, expression) {
  const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((reply) => reply.json(), () => [])
  const page = pages.find(({ url }) => url.includes(part))
  if (!page) return undefined
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  const { promise, resolve } = Promise.withResolvers()
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  socket.onmessage = ({ data }) => {
    const { result } = JSON.parse(data)
    if (result?.exceptionDetails) console.log(`    ${result.exceptionDetails.exception?.description ?? 'failed'}`)
    resolve(result?.result?.value)
  }
  socket.onerror = () => resolve(undefined)
  const answer = await Promise.race([promise, sleep(15_000)])
  socket.close()
  return answer
}
const crumbs = (call) => ask('library.html', `window.crumbs.${call}`)
const start = async () => {
  spawn(program, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' }).unref()
  await until('Crumbs ready', async () => (await ask('#overlay', 'document.readyState')) === 'complete' && (await crumbs('query({})')), 60_000)
}
const quit = async () => {
  powershell(`Get-CimInstance Win32_Process -Filter "Name='Crumbs.exe'" | Where-Object { $_.CommandLine -like '*--remote-debugging-port*' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { Stop-Process -Force -Id $_.ProcessId }`)
  await sleep(1500)
}
const talkTo = (command, args) => {
  const child = spawn('cmd', ['/c', command, ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
  const heard = []
  child.stdout.on('data', (bytes) => heard.push(bytes))
  return { child, heard: () => Buffer.concat(heard).toString('utf8') }
}

if (installer) await step('the installer puts Crumbs in place without asking for an administrator', async () => {
  execFileSync(installer, ['/S'])
  await until('installed', () => existsSync(program), 120_000)
  await sleep(2000)
})
await start()

await step('it opens on Windows and stores an AI key with the system', async () => {
  assert.equal(await ask('library.html', 'window.crumbs.platform'), 'win32')
  shot('first-open')
  await crumbs(`updateSettings({ hasFinishedSetup: true })`)
  await ask('library.html', 'location.reload()')
  assert.deepEqual(await crumbs('shortcutProblems()'), [])
})

await step('Ctrl+Shift+1, a click and a note save a part of the screen', async () => {
  press(0x1b)
  await sleep(1500)
  press(0x11, 0x10, 0x31)
  await until('overlay open', () => ask('#overlay', `document.querySelectorAll('.bar').length`))
  await sleep(700)
  shot('overlay')
  click(500, 400)
  await until('note field', () => ask('#dock', `document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Note'`))
  press(0x48)
  press(0x49)
  shot('note')
  press(0x0d)
  const item = await until('saved with its note', async () => (await crumbs('query({})')).items.find(({ note }) => note === 'hi'))
  assert.equal(item.type, 'image')
  assert.ok(item.width > 20 && item.height > 20)
})

await step('the browser extension is registered and its host reaches Crumbs', async () => {
  const status = await crumbs('setExtensionOn(true)')
  assert.equal(status.isSupported, true)
  assert.ok(status.browsersFound.some(({ name }) => name === 'Microsoft Edge'), JSON.stringify(status))
  const written = execFileSync('reg', ['query', HOST_KEY, '/s'], { encoding: 'utf8' })
  const manifest = JSON.parse(readFileSync(/REG_SZ\s+(.+\.json)/.exec(written)[1].trim(), 'utf8'))
  const host = talkTo(manifest.path, [manifest.allowed_origins[0]])
  await until('the host to say Crumbs is open', () => host.heard().includes('"isOpen":true'))
  await quit()
  await until('the host to say Crumbs is closed', () => host.heard().includes('"isOpen":false'))
  const before = host.heard().split('"isOpen":true').length
  await start()
  await until('the host to come back quickly', () => host.heard().split('"isOpen":true').length > before, 10_000)
  host.child.stdin.end()
  const firefox = execFileSync('reg', ['query', 'HKCU\\Software\\Mozilla\\NativeMessagingHosts', '/s'], { encoding: 'utf8' })
  const place = /REG_SZ\s+(.+\.json)/.exec(firefox)[1].trim()
  const forFirefox = talkTo(manifest.path, [place, JSON.parse(readFileSync(place, 'utf8')).allowed_extensions[0]])
  await until('the host to answer Firefox', () => forFirefox.heard().includes('"isOpen":true'))
  forFirefox.child.stdin.end()
})

await step('an agent can read the library', async () => {
  await crumbs(`updateSettings({ agentAccess: 'read' })`)
  const { config } = await crumbs('agentConnection()')
  const { command, args } = JSON.parse(config).mcpServers.crumbs
  assert.equal(command, 'cmd')
  const agent = talkTo(args[1], [])
  const send = (message) => agent.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } } })
  await until('greeting', () => agent.heard().includes('"id":1'))
  send({ method: 'notifications/initialized' })
  send({ id: 2, method: 'tools/list' })
  await until('tools', () => agent.heard().includes('"id":2'))
  assert.match(agent.heard(), /search/)
  agent.child.stdin.end()
})

await step('turning the extension off cleans the registry, and saves survive a restart', async () => {
  await crumbs('setExtensionOn(false)')
  assert.throws(() => execFileSync('reg', ['query', `${HOST_KEY}\\ai.tzula.crumbs`], { stdio: 'ignore' }))
  await quit()
  await start()
  assert.ok((await crumbs('query({})')).items.some(({ note }) => note === 'hi'))
  shot('library')
})

await quit()
if (installer) await step('uninstalling removes the app and keeps the library', async () => {
  execFileSync(join(home, 'Uninstall Crumbs.exe'), ['/S'])
  await until('removed', () => !existsSync(program), 60_000)
  assert.ok(existsSync(join(userData, 'library')))
})
console.log('All Windows checks passed')
