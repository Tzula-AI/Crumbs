import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app, BrowserWindow, clipboard, ClipboardItem, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, net, protocol, safeStorage, session, shell, Tray
} from 'electron'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dataMethods, type Reply } from '@shared/ipc'
import type { SignInProvider } from '@shared/providers'
import type { SaveInput, Settings, SettingsPatch } from '@shared/types'
import { Capture } from './capture'
import { createEngine } from './engine'
import type { Engine } from './engine/contract'
import type { Point } from './geometry'
import { closeDecoder, decodeImage, toPng, warmUpDecoder } from './images'
import { readPrivateAi } from './private-ai'
import { discardAreaShots, screenPermission } from './screenshot'
import { createLibraryWindow, isOwnPage, openInBrowser } from './windows'

const QUIT_DEADLINE_MS = 8000
const PRIVACY_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

if (process.env['CRUMBS_USER_DATA']) app.setPath('userData', process.env['CRUMBS_USER_DATA'])
protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

let engine: Engine
let capture: Capture
let library: BrowserWindow | null = null
let tray: Tray | null = null
let trayMenu: Menu | null = null
let quitting = false
const savesInProgress = new Set<Promise<unknown>>()

function showLibrary(): BrowserWindow {
  if (!library || library.isDestroyed()) {
    library = createLibraryWindow()
    library.on('close', (event) => {
      if (quitting || process.platform !== 'darwin') return
      event.preventDefault()
      hideLibrary()
    })
    library.on('closed', () => (library = null))
  } else {
    library.show()
    library.focus()
  }
  if (process.platform === 'darwin') app.focus({ steal: true })
  return library
}

function hideLibrary(): void {
  if (!library?.isFullScreen()) return library?.hide()
  library.once('leave-full-screen', () => library?.hide())
  library.setFullScreen(false)
}

function navigate(to: { view: 'search' | 'settings' }): void {
  const { webContents } = showLibrary()
  if (webContents.isLoading()) webContents.once('did-finish-load', () => webContents.send('library:navigate', to))
  else webContents.send('library:navigate', to)
}

function plainMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong.'
}

function handle(channel: string, run: (...args: never[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args): Promise<Reply> => {
    if (!event.senderFrame || !isOwnPage(event.senderFrame.url)) return { ok: false, message: 'Not allowed.' }
    try {
      return { ok: true, value: await run(...(args as never[])) }
    } catch (error) {
      return { ok: false, message: plainMessage(error) }
    }
  })
}

function on(channel: string, run: (...args: never[]) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (event.senderFrame && isOwnPage(event.senderFrame.url)) run(...(args as never[]))
  })
}

function applySettings(settings: Settings): void {
  nativeTheme.themeSource = settings.theme
  capture.setButtonVisible(settings.showButton)
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin })
  globalShortcut.unregisterAll()
  const actions: [string, () => void][] = [
    [settings.shortcutCapture, () => void capture.openWithScreen()],
    [settings.shortcutArea, () => void capture.openWithArea()],
    [settings.shortcutSearch, () => navigate({ view: 'search' })]
  ]
  for (const [accelerator, action] of actions) if (accelerator) registerShortcut(accelerator, action)
  buildMenus(settings)
}

function registerShortcut(accelerator: string, action: () => void): boolean {
  try {
    return globalShortcut.register(accelerator, action)
  } catch {
    return false
  }
}

async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  const before = await engine.settings()
  const after = await engine.updateSettings(patch)
  applySettings(after)
  const changed = (['shortcutCapture', 'shortcutArea', 'shortcutSearch'] as const).filter((key) => after[key] && after[key] !== before[key])
  const taken = changed.filter((key) => !globalShortcut.isRegistered(after[key]))
  if (taken.length) {
    applySettings(await engine.updateSettings(Object.fromEntries(taken.map((key) => [key, before[key]]))))
    throw new Error('Another app already uses that shortcut. Choose a different one.')
  }
  return after
}

function captureItems(settings: Settings): Electron.MenuItemConstructorOptions[] {
  return [
    { label: 'Save what’s on screen', accelerator: settings.shortcutCapture, registerAccelerator: false, click: () => void capture.openWithScreen() },
    { label: 'Save an area', accelerator: settings.shortcutArea, registerAccelerator: false, click: () => void capture.openWithArea() }
  ]
}

function buildMenus(settings: Settings): void {
  const openSettings: Electron.MenuItemConstructorOptions = { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => navigate({ view: 'settings' }) }
  const toggleButton: Electron.MenuItemConstructorOptions = {
    label: 'Show floating button', type: 'checkbox', checked: settings.showButton,
    click: () => void updateSettings({ showButton: !settings.showButton })
  }
  trayMenu = Menu.buildFromTemplate([
    ...captureItems(settings),
    { type: 'separator' },
    { label: 'Search', accelerator: settings.shortcutSearch, registerAccelerator: false, click: () => navigate({ view: 'search' }) },
    { label: 'Open Crumbs', click: () => void showLibrary() },
    { type: 'separator' },
    toggleButton,
    { ...openSettings, registerAccelerator: false },
    { label: 'Quit Crumbs', click: () => app.quit() }
  ])
  tray?.setContextMenu(trayMenu)
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin'
      ? [{ label: 'Crumbs', submenu: [{ role: 'about' }, { type: 'separator' }, openSettings, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as Electron.MenuItemConstructorOptions]
      : []),
    { label: 'File', submenu: [...captureItems(settings), { type: 'separator' }, { role: 'close' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as const, { role: 'reload' } as const])] },
    { role: 'windowMenu' }
  ]))
}

function buildTray(): void {
  const icon = nativeImage.createFromPath(join(import.meta.dirname, '../../resources/trayTemplate.png'))
  icon.addRepresentation({ scaleFactor: 2, buffer: readFileSync(join(import.meta.dirname, '../../resources/trayTemplate@2x.png')) })
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('Crumbs')
}

function serveMedia(): void {
  protocol.handle('media', async (request) => {
    const url = new URL(request.url)
    const kind = url.hostname
    const file = kind === 'item' || kind === 'thumb' ? engine.mediaFile(kind, url.pathname.slice(1)) : null
    if (!file) return new Response(null, { status: 404 })
    const response = await net.fetch(pathToFileURL(file.path).href)
    return new Response(response.body, {
      headers: { 'Content-Type': file.mime, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }
    })
  })
}

function lockDownPages(): void {
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond) =>
    respond(permission === 'clipboard-sanitized-write' && isOwnPage(contents.getURL())))
}

function connectPages(): void {
  for (const name of dataMethods) {
    if (!['updateSettings', 'save', 'signInToAi'].includes(name)) handle(name, (...args) => (engine[name] as (...rest: unknown[]) => unknown)(...args))
  }
  handle('updateSettings', updateSettings)
  handle('signInToAi', async (provider: SignInProvider) => {
    const settings = await engine.signInToAi(provider)
    showLibrary()
    return settings
  })
  handle('save', (input: SaveInput) => trackSave(engine.save(input)))
  handle('exportBoard', async (name: string, png: Uint8Array) => {
    const fileName = `${name.replace(/[/\\:*?"<>|]/g, ' ').trim() || 'Board'}.png`
    const options = { defaultPath: join(app.getPath('pictures'), fileName), filters: [{ name: 'PNG picture', extensions: ['png'] }] }
    const { canceled, filePath } = library ? await dialog.showSaveDialog(library, options) : await dialog.showSaveDialog(options)
    if (canceled || !filePath) return 'cancelled'
    await writeFile(filePath, png)
    return 'saved'
  })
  handle('screenPermission', screenPermission)
  handle('openScreenPermissionSettings', () => shell.openExternal(PRIVACY_PANE))
  handle('openUrl', openInBrowser)
  handle('copyImage', async (id: string) => {
    const file = engine.mediaFile('item', id)
    if (!file) throw new Error('This has no picture.')
    const png = await toPng(await readFile(file.path))
    if (!png.length) throw new Error('This picture could not be copied.')
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
  })
  ipcMain.on('drag', (event, id: string) => {
    const file = engine.mediaFile('item', id)
    const thumb = engine.mediaFile('thumb', id)
    if (file && thumb) event.sender.startDrag({ file: file.path, icon: nativeImage.createFromPath(thumb.path).resize({ width: 96 }) })
  })

  on('capture:open', () => void capture.openWithScreen())
  on('capture:close', () => capture.close())
  on('capture:area', () => void capture.openWithArea())
  on('capture:move', (dx: number, dy: number) => capture.moveButtonBy(dx, dy))
  on('capture:moved', () => capture.finishMovingButton())
  on('capture:library', () => {
    capture.close()
    showLibrary()
  })
  on('capture:menu', () => trayMenu?.popup())
  handle('capture:song', () => capture.playingSong())
  handle('capture:submit', (input: Parameters<Capture['submit']>[0]) => trackSave(capture.submit(input)))
  handle('capture:drop', (input: SaveInput) => trackSave(engine.save(input)))
}

const positionFile = () => join(app.getPath('userData'), 'button.json')

function loadPosition(): Point | null {
  try {
    const { x, y } = JSON.parse(readFileSync(positionFile(), 'utf8'))
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
  } catch {
    return null
  }
}

function sealKey(plain: string): Uint8Array {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer could not store the key safely, so it was not saved.')
  return safeStorage.encryptString(plain)
}

async function start(): Promise<void> {
  engine = await createEngine({
    dir: join(app.getPath('userData'), 'library'),
    privateAi: readPrivateAi(app.getPath('userData')),
    decodeImage,
    openInBrowser,
    secrets: { encrypt: sealKey, decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed)) },
    onLibraryChange: () => {
      if (library && !library.isDestroyed()) library.webContents.send('library:changed')
    }
  })
  warmUpDecoder()
  void discardAreaShots()
  serveMedia()
  lockDownPages()
  connectPages()
  buildTray()
  capture = new Capture({
    save: (input) => engine.save(input),
    loadPosition,
    storePosition: (center) => void writeFile(positionFile(), JSON.stringify(center))
  })
  applySettings(await engine.settings())
  showLibrary()
}

function trackSave<T>(saving: Promise<T>): Promise<T> {
  savesInProgress.add(saving)
  const forget = () => void savesInProgress.delete(saving)
  saving.then(forget, forget)
  return saving
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showLibrary)
  app.on('activate', showLibrary)
  app.on('window-all-closed', () => {})
  app.on('before-quit', (event) => {
    quitting = true
    if (!savesInProgress.size) {
      capture?.allowClosing()
      return void engine?.close()
    }
    event.preventDefault()
    const deadline = new Promise((done) => setTimeout(done, QUIT_DEADLINE_MS))
    void Promise.race([Promise.allSettled([...savesInProgress]), deadline]).then(() => {
      savesInProgress.clear()
      app.quit()
    })
  })
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    capture?.destroy()
    closeDecoder()
    void discardAreaShots()
  })
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox('Crumbs could not start', plainMessage(error))
    app.exit(1)
  })
}
