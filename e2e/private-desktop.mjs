import { execFileSync, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const SIZE = '1440x900'
const has = (tool) => {
  try {
    execFileSync('which', [tool], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export async function openPrivateDesktop() {
  const server = has('Xvfb') ? 'Xvfb' : has('Xvnc') ? 'Xvnc' : null
  const missing = [!server && 'Xvfb or Xvnc', ...['kwin_x11', 'dbus-daemon', 'xdotool', 'pipewire', 'pipewire-pulse', 'wireplumber', 'pactl'].map((tool) => !has(tool) && tool)].filter(Boolean)
  if (missing.length) throw new Error(`The private test desktop needs ${missing.join(', ')}`)

  const home = await mkdtemp(join(tmpdir(), 'crumbs-desktop-'))
  await mkdir(join(home, 'run'), { mode: 0o700 })
  await mkdir(join(home, 'config/wireplumber/wireplumber.conf.d'), { recursive: true })
  const devices = ['alsa', 'alsa-midi', 'bluez', 'bluez-midi', 'v4l2', 'libcamera'].map((name) => `monitor.${name} = disabled`).join(', ')
  await writeFile(join(home, 'config/wireplumber/wireplumber.conf.d/no-devices.conf'), `wireplumber.profiles = { main = { ${devices} } }\n`)

  const taken = new Set(await readdir('/tmp/.X11-unix').catch(() => []))
  const free = Array.from({ length: 100 }, (_, index) => 90 + index).filter((number) => !taken.has(`X${number}`))
  if (!free.length) throw new Error('No free display for the private test desktop')
  const display = `:${free[Math.floor(Math.random() * free.length)]}`
  const { WAYLAND_DISPLAY: _wayland, ...inherited } = process.env
  const env = {
    ...inherited, DISPLAY: display, XDG_SESSION_TYPE: 'x11', XAUTHORITY: join(home, 'none'), XDG_RUNTIME_DIR: join(home, 'run'), XDG_CONFIG_HOME: join(home, 'config'),
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(home, 'run/bus')}`, PULSE_SERVER: `unix:${join(home, 'run/pulse/native')}`, QT_QPA_PLATFORM: 'xcb', LIBGL_ALWAYS_SOFTWARE: '1'
  }
  const children = []
  const start = (tool, args = []) => children.push(spawn(tool, args, { env, stdio: 'ignore' }))
  const close = async () => {
    for (const child of children.reverse()) child.kill()
    await sleep(300)
    await rm(home, { recursive: true, force: true })
  }
  try {
    if (server === 'Xvfb') start('Xvfb', [display, '-screen', '0', `${SIZE}x24`, '-nolisten', 'tcp'])
    else start('Xvnc', [display, '-geometry', SIZE, '-depth', '24', '-SecurityTypes', 'None', '-localhost', '-interface', '127.0.0.1', '-rfbport', String(5900 + Number(display.slice(1)))])
    start('dbus-daemon', ['--session', '--nofork', `--address=${env.DBUS_SESSION_BUS_ADDRESS}`])
    await sleep(1500)
    start('kwin_x11', ['--no-kactivities'])
    start('pipewire')
    await sleep(500)
    start('wireplumber')
    start('pipewire-pulse')
    await sleep(1500)
    const sound = (...args) => execFileSync('pactl', args, { env, stdio: 'ignore' })
    sound('load-module', 'module-null-sink', 'sink_name=quiet')
    sound('set-default-sink', 'quiet')
    sound('set-source-volume', 'quiet.monitor', '100%')
  } catch (error) {
    await close()
    throw error
  }
  return { env, close, input: (...args) => execFileSync('xdotool', args.map(String), { env }).toString() }
}
