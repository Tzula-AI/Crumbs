import type { Rect } from '@shared/capture'
import { X11Connection } from './connection'

export interface DesktopWindow {
  id: number
  title: string
  appName: string
  isPanel: boolean
  bounds: Rect
}

export interface PixelPicture {
  width: number
  height: number
  bgra: Buffer
}

const ANY_TYPE = 0
const LONGEST_PROPERTY = 4096

let connecting: Promise<X11Connection> | null = null

export const isX11Session = () =>
  process.platform === 'linux' && !!process.env['DISPLAY'] && process.env['XDG_SESSION_TYPE'] !== 'wayland' && !process.env['WAYLAND_DISPLAY']

async function connection(): Promise<X11Connection> {
  if (connecting && !(await connecting.catch(() => null))?.isOpen) connecting = null
  connecting ??= X11Connection.open(process.env['DISPLAY'] ?? '')
  return connecting
}

export function closeDesktop(): void {
  void connecting?.then((x) => x.close(), () => {})
  connecting = null
}

export async function readPixels(area: Rect): Promise<PixelPicture> {
  const x = await connection()
  const payload = Buffer.alloc(16)
  payload.writeUInt32LE(x.root, 0)
  payload.writeInt16LE(area.x, 4)
  payload.writeInt16LE(area.y, 6)
  payload.writeUInt16LE(area.width, 8)
  payload.writeUInt16LE(area.height, 10)
  payload.writeUInt32LE(0xffffffff, 12)
  const { body } = await x.request(73, 2, payload)
  if (body.length < area.width * area.height * 4) throw new Error('This display does not use 32-bit colour')
  const pixels = new Uint32Array(body.buffer, body.byteOffset, area.width * area.height)
  for (let index = 0; index < pixels.length; index++) pixels[index] |= 0xff000000
  return { width: area.width, height: area.height, bgra: body }
}

export async function nudgePointer(by: number): Promise<void> {
  const x = await connection()
  const payload = Buffer.alloc(20)
  payload.writeInt16LE(by, 16)
  x.send(41, 0, payload)
}

async function property(x: X11Connection, window: number, name: string): Promise<Buffer> {
  const payload = Buffer.alloc(20)
  payload.writeUInt32LE(window, 0)
  payload.writeUInt32LE(await x.atom(name), 4)
  payload.writeUInt32LE(ANY_TYPE, 8)
  payload.writeUInt32LE(LONGEST_PROPERTY, 16)
  const { header, body } = await x.request(20, 0, payload)
  return body.subarray(0, header.readUInt32LE(16) * (header[1] / 8))
}

const numbers = (value: Buffer) => Array.from({ length: value.length >> 2 }, (_, index) => value.readUInt32LE(index * 4))

async function outerBounds(x: X11Connection, window: number): Promise<Rect> {
  const target = Buffer.alloc(4)
  target.writeUInt32LE(window)
  const translation = Buffer.alloc(12)
  translation.writeUInt32LE(window, 0)
  translation.writeUInt32LE(x.root, 4)
  const [geometry, origin, frame, shadow] = await Promise.all([
    x.request(14, 0, target), x.request(40, 0, translation), property(x, window, '_NET_FRAME_EXTENTS'), property(x, window, '_GTK_FRAME_EXTENTS')
  ])
  const [frameLeft = 0, frameRight = 0, frameTop = 0, frameBottom = 0] = numbers(frame)
  const [shadowLeft = 0, shadowRight = 0, shadowTop = 0, shadowBottom = 0] = numbers(shadow)
  return {
    x: origin.header.readInt16LE(12) - frameLeft + shadowLeft,
    y: origin.header.readInt16LE(14) - frameTop + shadowTop,
    width: geometry.header.readUInt16LE(16) + frameLeft + frameRight - shadowLeft - shadowRight,
    height: geometry.header.readUInt16LE(18) + frameTop + frameBottom - shadowTop - shadowBottom
  }
}

async function describe(x: X11Connection, id: number, currentDesktop: number): Promise<DesktopWindow | null> {
  const [title, className, state, type, desktop, bounds, hidden, dock, desktopType] = await Promise.all([
    property(x, id, '_NET_WM_NAME'), property(x, id, 'WM_CLASS'), property(x, id, '_NET_WM_STATE'), property(x, id, '_NET_WM_WINDOW_TYPE'),
    property(x, id, '_NET_WM_DESKTOP'), outerBounds(x, id),
    x.atom('_NET_WM_STATE_HIDDEN'), x.atom('_NET_WM_WINDOW_TYPE_DOCK'), x.atom('_NET_WM_WINDOW_TYPE_DESKTOP')
  ])
  const types = numbers(type)
  const [onDesktop = currentDesktop] = numbers(desktop)
  const isElsewhere = onDesktop !== currentDesktop && onDesktop !== 0xffffffff
  if (numbers(state).includes(hidden) || types.includes(desktopType) || isElsewhere || bounds.width < 1 || bounds.height < 1) return null
  return { id, title: title.toString('utf8'), appName: readableAppName(className.toString('latin1')), isPanel: types.includes(dock), bounds }
}

export async function windowsFrontToBack(ignored: ReadonlySet<number>): Promise<DesktopWindow[]> {
  const x = await connection()
  const [stacking, current] = await Promise.all([property(x, x.root, '_NET_CLIENT_LIST_STACKING'), property(x, x.root, '_NET_CURRENT_DESKTOP')])
  const ids = numbers(stacking).filter((id) => !ignored.has(id))
  const windows = await Promise.all(ids.map((id) => describe(x, id, numbers(current)[0] ?? 0).catch(() => null)))
  return windows.filter((window) => window !== null).reverse()
}

const KNOWN_APPS: Record<string, string> = {
  'google-chrome': 'Google Chrome', 'chromium': 'Chromium', 'chromium-browser': 'Chromium', 'firefox': 'Firefox', 'org.mozilla.firefox': 'Firefox', 'brave-browser': 'Brave', 'microsoft-edge': 'Microsoft Edge', 'code': 'VS Code'
}

export function readableAppName(wmClass: string): string {
  const [instance = '', name = ''] = wmClass.split('\0')
  const known = KNOWN_APPS[name.toLowerCase()] ?? KNOWN_APPS[instance.toLowerCase()]
  if (known) return known
  const last = (name || instance).split('.').at(-1) ?? ''
  return last && last[0].toUpperCase() + last.slice(1)
}
