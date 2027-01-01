import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, powerMonitor, protocol, safeStorage, session, shell, Tray, type NativeImage
} from 'electron'
import { createReadStream, readFileSync } from 'node:fs'
import { chmod, readFile, stat, writeFile } from 'node:fs/promises'
import { AGENT_BACKGROUND } from '@shared/bridge'
import { connectMethods, dataMethods, markupMethods, type Reply } from '@shared/ipc'
import type { MarkupSave, MarkupSaved } from '@shared/marks'
import type { SignInProvider } from '@shared/providers'
import { updateMethods } from '@shared/updates'
import type { GlassArea, NoteDraft, OverlayChoice, PickMode, Point, Recorded, Rect } from '@shared/capture'
import type { ExtensionKind, SaveInput, Settings, SettingsPatch } from '@shared/types'
import { Capture } from './capture'
import { sniffPicture } from './engine/media'
import { Connect } from './connect'
import { copyFileAt, copyPicture, isClipboardSecret, linkOnClipboard, pictureOnClipboard, readCopied } from './copied'
import { OwnCopy } from './copied/own'
import { CaptureMemory } from './capture/memory'
import { createEngine } from './engine'
import type { Engine } from './engine/contract'
import { OnDeviceReader, readerScheme } from './local'
import { closeDecoder, decodeImage, isBlackIn, smallJpeg, toPng } from './images'
import { readPrivateAi } from './private-ai'
import { filesInFolder, readFromFolder } from './folders'
import { byteRange } from './media-range'
import { copyWithOriginalName, fromOneRevision, opensSafely, removeCopiesOf, removeCopiesWithHidden, removeOldCopies } from './originals'
import { shortcutNames, Shortcuts } from './shortcuts'
import { screenPermission } from './screenshot'
import { createPickup } from './screenshots'
import type { ScreenshotPickup } from './screenshots/pickup'
import { AgentPost } from './send-to-agent'
import type { AgentApp, AgentTarget } from '@shared/agents'
import type { Updates } from './updates'
import { createUpdates } from './updates/create'
import { createLibraryWindow, isOwnPage, openInBrowser } from './windows'

const QUIT_DEADLINE_MS = 8000
const LAST_STEP_MS = 1500
const PAGE_SAVE_LIMIT_MS = 2000
const MARKS_SAVE_LIMIT_MS = 30_000
const ASKED_FOR_MS = 1000
const SENT_KEPT_FOR_DAYS = 30
const PRIVACY_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const agentBackground = process.argv.includes(AGENT_BACKGROUND)
const AT_LOGIN = '--at-login'
const FOLDERS_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'

if (process.platform === 'win32') app.setAppUserModelId('ai.tzula.crumbs')
if (process.env['CRUMBS_USER_DATA']) app.setPath('userData', process.env['CRUMBS_USER_DATA'])
app.commandLine.appendSwitch('process-per-site')
protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: readerScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let engine: Engine
let capture: Capture
let shortcuts: Shortcuts
let connect: Connect
let pickup: ScreenshotPickup | undefined
let updates: Updates | undefined
let library: BrowserWindow | null = null
let tray: Tray | null = null
let trayMenu: Menu | null = null
let quitting = false
let isSettled = false
let opensAgain = false
let hasUnsavedMarks = false
let markingId = ''
let libraryAskedForAt = -Infinity
const ownCopy = new OwnCopy(pictureOnClipboard)
const filesToRead = new Set<string>()
const workInProgress = new Set<Promise<unknown>>()

function reopen(): void {
  if (quitting) opensAgain = true
  else showLibrary()
}

function showLibrary(): BrowserWindow {
  libraryAskedForAt = performance.now()
  if (!library || library.isDestroyed()) {
    library = createLibraryWindow()
    library.on('close', (event) => {
      if (isSettled) return
      event.preventDefault()
      if (quitting) return
      const closing = library
      const hidesFirst = process.platform === 'darwin' && !hasUnsavedMarks
      if (hidesFirst) hideLibrary()
      void untilDone(finishEdits(closing)).then((isSaved) => {
        if (!isSaved || hidesFirst) return
        if (process.platform === 'darwin') hideLibrary()
        else closing?.destroy()
      })
    })
    library.webContents.on('did-navigate', () => (hasUnsavedMarks = false))
    library.webContents.on('render-process-gone', () => (hasUnsavedMarks = false))
    library.on('closed', () => {
      library = null
      hasUnsavedMarks = false
      shortcuts.setRecording(false)
    })
  } else {
    library.show()
    library.focus()
  }
  if (process.platform === 'darwin') app.focus({ steal: true })
  return library
}

async function finishEdits(window: BrowserWindow | null): Promise<boolean> {
  if (!window || window.isDestroyed() || window.webContents.isCrashed()) return true
  const hadUnsavedMarks = hasUnsavedMarks
  const { promise, resolve } = Promise.withResolvers<boolean>()
  const answered = (event: Electron.IpcMainEvent, isSaved: boolean) => {
    if (event.sender === window.webContents) resolve(isSaved || !hadUnsavedMarks)
  }
  ipcMain.on('library:left', answered)
  const closed = () => resolve(true)
  window.once('closed', closed)
  const limit = setTimeout(() => resolve(!hadUnsavedMarks), hadUnsavedMarks ? MARKS_SAVE_LIMIT_MS : PAGE_SAVE_LIMIT_MS)
  window.webContents.send('library:leaving')
  const mayLeave = await promise
  clearTimeout(limit)
  ipcMain.off('library:left', answered)
  if (!window.isDestroyed()) window.off('closed', closed)
  if (mayLeave && !(window.isDestroyed() || window.webContents.isCrashed())) finishMarking(markingId)
  return mayLeave
}

function finishMarking(id: string): void {
  if (id === markingId) markingId = ''
  if (id) engine.finishMarking(id)
}

function hideLibrary(): void {
  if (!library?.isFullScreen()) return library?.hide()
  library.once('leave-full-screen', () => library?.hide())
  library.setFullScreen(false)
}

function navigate(to: { view: 'search' | 'settings' } | { view: 'item'; id: string; marksUp?: boolean }): void {
  if (quitting) return
  const { webContents } = showLibrary()
  if (webContents.isLoading()) webContents.once('did-finish-load', () => webContents.send('library:navigate', to))
  else webContents.send('library:navigate', to)
}

function plainMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong.'
}

const isLibrary = ({ sender, senderFrame }: Electron.IpcMainInvokeEvent) => sender === library?.webContents && senderFrame === sender.mainFrame

function handle(channel: string, run: (...args: never[]) => unknown, mayAsk: (event: Electron.IpcMainInvokeEvent) => boolean = () => true): void {
  ipcMain.handle(channel, async (event, ...args): Promise<Reply> => {
    if (!event.senderFrame || !isOwnPage(event.senderFrame.url) || !mayAsk(event)) return { ok: false, message: 'Not allowed.' }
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

function onDock(channel: string, run: (...args: never[]) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (event.senderFrame && isOwnPage(event.senderFrame.url) && capture.ownsDock(event.sender)) run(...(args as never[]))
  })
}

function applySettings(settings: Settings): void {
  nativeTheme.themeSource = settings.theme
  capture.setButtonVisible(settings.showButton)
  capture.playsSound = settings.playsSound
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin, args: [AT_LOGIN] })
  shortcuts.apply(settings)
  if (!quitting) pickup?.apply(settings)
  buildMenus(settings)
}

async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  const before = await engine.settings()
  const after = await engine.updateSettings(patch)
  applySettings(after)
  await connect.accessChanged(after)
  const changed = shortcutNames.filter((key) => after[key] && after[key] !== before[key])
  const taken = changed.filter((key) => shortcuts.problems.includes(key))
  if (taken.length) {
    applySettings(await engine.updateSettings(Object.fromEntries(taken.map((key) => [key, before[key]]))))
    throw new Error('Another app already uses that shortcut. Choose a different one.')
  }
  return after
}

function captureItem(settings: Settings): Electron.MenuItemConstructorOptions {
  return { label: 'Save something', accelerator: settings.shortcutCapture, registerAccelerator: false, click: () => void capture.open() }
}

function copiedItem(settings: Settings): Electron.MenuItemConstructorOptions {
  return { label: 'Save what you copied', accelerator: settings.shortcutCopied, registerAccelerator: false, click: () => void capture.saveCopied() }
}

function buildMenus(settings: Settings): void {
  const openSettings: Electron.MenuItemConstructorOptions = { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => navigate({ view: 'settings' }) }
  const toggleButton: Electron.MenuItemConstructorOptions = {
    label: 'Show floating button', type: 'checkbox', checked: settings.showButton,
    click: () => void updateSettings({ showButton: !settings.showButton })
  }
  trayMenu = Menu.buildFromTemplate([
    captureItem(settings),
    copiedItem(settings),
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
      ? [{ label: 'Crumbs', submenu: [{ role: 'about' }, { type: 'separator' }, openSettings, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { label: 'Close Crumbs', accelerator: 'Command+Q', click: () => library?.close() }, { label: 'Quit Crumbs', accelerator: 'Command+Alt+Q', click: () => app.quit() }] } as Electron.MenuItemConstructorOptions]
      : []),
    { label: 'File', submenu: [captureItem(settings), copiedItem(settings), { type: 'separator' }, { role: 'close' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as const, { role: 'reload' } as const])] },
    { role: 'windowMenu' }
  ]))
}

function smallPictureOf(id: string, page = 0): NativeImage {
  for (const kind of ['thumb', 'item'] as const) {
    const file = engine.mediaFile(kind, id, page)
    const picture = nativeImage.createFromPath(file?.path ?? '')
    if (!picture.isEmpty()) return picture
  }
  return nativeImage.createEmpty()
}

function trayIcon(): NativeImage {
  if (process.platform === 'win32') return nativeImage.createFromPath(join(import.meta.dirname, '../../resources/icon.png')).resize({ width: 32, quality: 'best' })
  const icon = nativeImage.createFromPath(join(import.meta.dirname, '../../resources/trayTemplate.png'))
  icon.addRepresentation({ scaleFactor: 2, buffer: readFileSync(join(import.meta.dirname, '../../resources/trayTemplate@2x.png')) })
  icon.setTemplateImage(true)
  return icon
}

function buildTray(): void {
  tray = new Tray(trayIcon())
  if (process.platform === 'win32') tray.on('click', () => void showLibrary())
  tray.setToolTip('Crumbs')
}

const readMedia = (bytes: Uint8Array, mime: string, name: string) => capture.readMedia(bytes, mime, name)
const surfacePages = () => session.fromPartition('surfaces')
const dockPages = () => session.fromPartition('dock')
const ownPages = () => [session.defaultSession, surfacePages(), dockPages()]
const copiesFolder = () => join(app.getPath('userData'), 'opened')
const originalsFolder = () => join(app.getPath('userData'), 'agent-originals')
const sentFolder = () => join(app.getPath('userData'), 'sent-to-agents')

function originalOf(id: string, page = 0, folder = copiesFolder()): Promise<string> {
  return fromOneRevision(engine.timesMarked, async () => {
    const item = await engine.get(id)
    const file = (page ? null : engine.mediaFile('media', id)) ?? engine.mediaFile('item', id, page)
    if (!item || !file) throw new Error('This has no file.')
    return copyWithOriginalName(folder, item, file.path)
  }, () => removeCopiesOf(folder, id))
}

async function saveMarkup(id: string, page: number, save: MarkupSave): Promise<MarkupSaved | null> {
  const saved = await engine.saveMarkup(id, page, save)
  if (saved?.hasChangedHidden) await Promise.allSettled([copiesFolder(), originalsFolder()].map((folder) => removeCopiesOf(folder, id)))
  return saved
}

function serveMedia(): void {
  const serve = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const kind = url.hostname
    const page = Number(url.searchParams.get('page') ?? 0)
    const isKnown = kind === 'item' || kind === 'thumb' || kind === 'media'
    const file = isKnown && Number.isSafeInteger(page) && page >= 0 ? engine.mediaFile(kind, url.pathname.slice(1), page || undefined) : null
    const size = file && (await stat(file.path).then((found) => found.size, () => null))
    if (!file || size === null) return new Response(null, { status: 404 })
    const range = byteRange(request.headers.get('range'), size)
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    const { start, end } = range ?? { start: 0, end: size - 1 }
    const body = size ? (Readable.toWeb(createReadStream(file.path, { start, end })) as ReadableStream) : null
    return new Response(body, {
      status: range ? 206 : 200,
      headers: {
        'Content-Type': file.mime, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
      }
    })
  }
  for (const { protocol } of ownPages()) protocol.handle('media', serve)
}

function lockDownPages(): void {
  for (const pages of ownPages()) pages.setPermissionRequestHandler((contents, permission, respond) =>
    respond(isOwnPage(contents.getURL()) && (permission === 'clipboard-sanitized-write' || (permission === 'fullscreen' && contents === library?.webContents) || (capture.isRecorder(contents) && (permission === 'media' || permission === 'display-capture')))))
}

async function copyItem(id: string, page = 0): Promise<void> {
  const isPlayedOrRead = ['video', 'sound', 'file'].includes((await engine.get(id))?.type ?? '')
  if (isPlayedOrRead && !page && engine.mediaFile('media', id)) return copyFileAt(await originalOf(id))
  const file = engine.mediaFile('item', id, page)
  if (!file) throw new Error('This has no picture.')
  await copyPicture(await toPng(await readFile(file.path)))
}

function connectPages(): void {
  for (const name of dataMethods) {
    if (!['updateSettings', 'save', 'signInToAi', 'deleteForever', 'emptyBin'].includes(name)) handle(name, (...args) => (engine[name] as (...rest: unknown[]) => unknown)(...args))
  }
  handle('updateSettings', updateSettings)
  handle('deleteForever', (ids: string[]) => untilDone(pickup!.deleteWithFiles(ids, () => engine.deleteForever(ids))))
  handle('emptyBin', () => untilDone(pickup!.deleteWithFiles('all', () => engine.emptyBin())))
  handle('signInToAi', async (provider: SignInProvider) => {
    const settings = await engine.signInToAi(provider)
    showLibrary()
    return settings
  })
  handle('save', (input: SaveInput) => capture.remember(engine.save(input)))
  handle('saveCopied', async (boardId?: string) => {
    const copied = await readCopied(readMedia)
    return Promise.all(copied.saveWith((input) => capture.remember(engine.save({ ...input, boardId }))))
  })
  handle('copiedLink', linkOnClipboard)
  handle('isCopySecret', isClipboardSecret)
  handle('exportBoard', async (name: string, png: Uint8Array) => {
    const fileName = `${name.replace(/[/\\:*?"<>|]/g, ' ').trim() || 'Board'}.png`
    const options = { defaultPath: join(app.getPath('pictures'), fileName), filters: [{ name: 'PNG picture', extensions: ['png'] }] }
    const { canceled, filePath } = library ? await dialog.showSaveDialog(library, options) : await dialog.showSaveDialog(options)
    if (canceled || !filePath) return 'cancelled'
    await writeFile(filePath, png)
    return 'saved'
  })
  for (const name of connectMethods) if (name !== 'showExtensionFolder') handle(name, (...args) => (connect[name] as (...rest: unknown[]) => unknown)(...args))
  handle('showExtensionFolder', (kind: ExtensionKind) => {
    const { paths } = connect.extensionStatus()
    shell.showItemInFolder(kind === 'firefox' ? paths.firefox : join(paths[kind], 'manifest.json'))
  })
  handle('openFile', async (id: string, page?: number) => {
    const copy = await originalOf(id, page)
    if (opensSafely(copy) && !(await shell.openPath(copy))) return 'opened'
    shell.showItemInFolder(copy)
    return 'shown-in-folder'
  })
  handle('showInFolder', async (id: string, page?: number) => shell.showItemInFolder(await originalOf(id, page)))
  const agents = new AgentPost({
    engine, folder: sentFolder(),
    isInstalled: (scheme) => app.getApplicationNameForProtocol(scheme) !== '',
    open: (link) => shell.openExternal(link),
    copy: (text) => clipboard.writeText(text)
  })
  handle('agentApps', () => agents.apps())
  handle('isAgentInstalled', (agent: AgentApp) => agents.isInstalled(agent))
  handle('sendToAgent', (target: AgentTarget, ids: string[]) => agents.send(target, ids))
  handle('folder:list', async (path: string) => {
    const files = await filesInFolder(path)
    for (const file of files ?? []) filesToRead.add(file)
    return files
  })
  handle('folder:read', (path: string) => {
    if (!filesToRead.delete(path)) throw new Error('This file could not be read.')
    return readFromFolder(path)
  })
  handle('shortcutProblems', () => shortcuts.problems)
  handle('setRecordingShortcut', (isRecording: boolean) => shortcuts.setRecording(isRecording))
  handle('screenPermission', screenPermission)
  handle('openScreenPermissionSettings', () => shell.openExternal(PRIVACY_PANE))
  handle('screenshotStatus', () => pickup?.status())
  handle('lookForScreenshots', () => pickup?.look())
  handle('bringInScreenshots', () => pickup?.bringIn())
  handle('stopBringingInScreenshots', () => pickup?.stopBringingIn())
  handle('openFolderPermissionSettings', () => shell.openExternal(FOLDERS_PANE))
  handle('openUrl', openInBrowser)
  handle('copyItem', (id: string, page?: number) => ownCopy.put(Promise.resolve({ id }), () => copyItem(id, page), page))
  connectMarkup()
  ipcMain.on('drag', (event, id: string, page?: number) => {
    const file = engine.mediaFile('item', id, page)
    if (!file) return
    const picture = smallPictureOf(id, page)
    const icon = picture.isEmpty() ? nativeImage.createFromPath(join(import.meta.dirname, '../../resources/icon.png')) : picture
    event.sender.startDrag({ file: file.path, icon: icon.resize({ width: 96 }) })
  })

  ipcMain.on('surface:glass', ({ sender, senderFrame }, areas: GlassArea[]) => { if (senderFrame && isOwnPage(senderFrame.url) && Array.isArray(areas)) capture.setGlass(sender, areas) })
  on('capture:open', () => void capture.open())
  on('capture:problem', (message: string) => capture.tellProblem(message))
  on('capture:finish-pages', () => capture.finishPages())
  handle('overlay:parts', (point: Point, mode: PickMode) => capture.partsAt(point, mode))
  on('overlay:outlined', (area: Rect) => capture.outlined(area))
  handle('overlay:picture', () => capture.picture())
  on('overlay:frozen', (isFrozen: boolean, isAskedFor: boolean) => capture.setFrozen(isFrozen, isAskedFor))
  on('overlay:save', (choice: OverlayChoice, addsPage: boolean) => void capture.choose(choice, addsPage))
  on('overlay:dropped', (inputs: SaveInput[]) => capture.saveDropped(inputs))
  on('overlay:record', (region: Rect | null) => capture.record(region))
  on('overlay:repeat', () => capture.repeatLastArea())
  on('overlay:undo', () => void capture.undoLastSave())
  on('overlay:letters', (isShown: boolean) => capture.setLettersShown(isShown))
  on('overlay:close', () => capture.leaveOverlay())
  onDock('dock:solid', (areas: Rect[]) => capture.setSolidAreas(areas))
  onDock('dock:over-solid', (isOver: boolean) => capture.setPointerOverSolid(isOver))
  onDock('dock:recording-started', () => capture.recordingStarted())
  onDock('dock:recorded', (result: Recorded) => capture.recorded(result))
  onDock('dock:recording-failed', (message: string) => capture.recordingFailed(message))
  onDock('dock:cancel-recording', () => capture.cancelRecording())
  onDock('dock:hide-recorder', () => capture.hideRecorder())
  onDock('dock:draft', (draft: NoteDraft) => capture.notes.changeDraft(draft))
  onDock('dock:close-note', () => capture.closeNote())
  onDock('dock:undo', () => capture.undoSave())
  onDock('dock:open-item', () => capture.openSavedItem())
  onDock('dock:mark-up', () => capture.openSavedItem(true))
  onDock('dock:settings', () => capture.openSettings())
  onDock('dock:dismiss', () => capture.dismissDock())
  handle('button:save', async (inputs: SaveInput[]) => void (await Promise.all(inputs.map((input) => capture.remember(engine.save(input))))))
  on('button:drag-entered', () => void capture.answerDrag().catch(() => {}))
  on('button:move', (dx: number, dy: number) => capture.moveButtonBy(dx, dy))
  on('button:moved', () => capture.finishMovingButton())
  on('button:menu', () => trayMenu?.popup())
}

function connectMarkup(): void {
  const answers: Record<(typeof markupMethods)[number], (...args: never[]) => unknown> = {
    markup: (id: string, page: number) => engine.markup(id, page),
    originalPicture: async (id: string, page: number) => {
      const file = engine.originalPicture(id, page)
      if (!file) throw new Error('This has no picture.')
      return { bytes: await readFile(file.path), mime: file.mime }
    },
    saveMarkup: (id: string, page: number, save: MarkupSave) => untilDone(saveMarkup(id, page, save)),
    replaceCopied: (id: string, page: number) => ownCopy.replace(id, page, () => copyItem(id, page)),
    startMarking: (id: string) => {
      markingId = id
      engine.startMarking(id)
    },
    finishMarking,
    closeHideNotice: (id: string) => engine.closeHideNotice(id),
    takenOff: (ownerId: string) => engine.takenOff(ownerId),
    putBackTaken: (takenId: string) => engine.putBackTaken(takenId),
    deleteTaken: (takenId: string) => engine.deleteTaken(takenId),
    copyWithComments: (id: string, page: number, png: Uint8Array) => ownCopy.put(Promise.resolve({ id }), () => copyPicture(png), page)
  }
  for (const name of markupMethods) handle(name, answers[name], isLibrary)
  ipcMain.on('library:marks-unsaved', (event, isUnsaved: boolean) => {
    if (event.sender === library?.webContents) hasUnsavedMarks = isUnsaved
  })
}

function connectUpdates(): void {
  const created = createUpdates((status) => {
    connect.installing(status.state === 'installing')
    if (!quitting && library && !library.isDestroyed()) library.webContents.send('update:changed', status)
  })
  updates = created
  for (const name of updateMethods) handle(name, () => created[name]())
}

function sealKey(plain: string): Uint8Array {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer could not store the key safely, so it was not saved.')
  return safeStorage.encryptString(plain)
}

async function start(): Promise<void> {
  const startsAtLogin = process.argv.includes(AT_LOGIN) || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin)
  engine = await createEngine({
    dir: join(app.getPath('userData'), 'library'),
    privateAi: readPrivateAi(app.getPath('userData')),
    decodeImage,
    isBlackIn,
    localReader: new OnDeviceReader(
      {
        models: join(app.getPath('userData'), 'models'),
        runtime: join(import.meta.dirname, '../../resources/onnxruntime'),
        page: join(import.meta.dirname, 'reader-page.js')
      },
      (address, init) => net.fetch(String(address), init)
    ),
    power: {
      isOnBattery: () => powerMonitor.onBatteryPower,
      whenChanged: (notify) => void powerMonitor.on('on-ac', notify).on('on-battery', notify)
    },
    openInBrowser,
    secrets: { encrypt: sealKey, decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed)) },
    onChatMessage: (change) => {
      if (!quitting && library && !library.isDestroyed()) library.webContents.send('library:chat', change)
    },
    onLibraryChange: () => {
      if (!quitting && library && !library.isDestroyed()) library.webContents.send('library:changed')
    }
  })
  serveMedia()
  lockDownPages()
  buildTray()
  connect = createConnect()
  const memory = new CaptureMemory(join(app.getPath('userData'), 'capture.json'))
  shortcuts = new Shortcuts({
    actions: { shortcutCapture: () => void capture.open(), shortcutSearch: () => navigate({ view: 'search' }), shortcutCopied: () => void capture.saveCopied() },
    problemsChanged: (problems) => {
      if (!quitting && library && !library.isDestroyed()) library.webContents.send('shortcuts:problems', problems)
    }
  })
  capture = new Capture({
    engine,
    browsers: connect.browsers,
    lacksExtension: () => {
      const { isSupported, browsersFound, connected } = connect.extensionStatus()
      return isSupported && browsersFound.some(({ isClosedOff }) => !isClosedOff) && !connected.length
    },
    memory,
    surfacePages: surfacePages(),
    dockPages: dockPages(),
    untilDone,
    readCopied: () => readCopied(readMedia),
    copyPicture,
    copyOwn: (saving, write, page) => ownCopy.put(saving, write, page),
    copyItem,
    openItem: (id, marksUp) => navigate({ view: 'item', id, marksUp }),
    openSettings: () => navigate({ view: 'settings' })
  })
  pickup = createPickup({
    stateFile: join(app.getPath('userData'), 'screenshots.json'),
    places: { platform: process.platform, home: app.getPath('home'), desktop: app.getPath('desktop'), pictures: app.getPath('pictures') },
    onlyFolder: process.env['CRUMBS_SCREENSHOTS'],
    engine,
    decodeImage,
    toPng,
    readMedia: (bytes, mime, name) => capture.readMedia(bytes, mime, name),
    untilDone,
    trash: (path) => shell.trashItem(path)
  })
  connectPages()
  connectUpdates()
  const settings = await engine.settings()
  applySettings(settings)
  app.on('browser-window-focus', () => {
    shortcuts.retryMissing()
    pickup?.look()
  })
  for (const folder of [copiesFolder(), originalsFolder()]) {
    void removeOldCopies(folder)
    void removeCopiesWithHidden(folder, async (id) => (await engine.get(id))?.hidesPart === true).catch(() => undefined)
  }
  void removeOldCopies(sentFolder(), SENT_KEPT_FOR_DAYS)
  await connect.start().catch((error) => console.error('Browsers and agents can not connect:', plainMessage(error)))
  if (!agentBackground && (!startsAtLogin || !settings.hasFinishedSetup)) showLibrary()
  app.on('activate', reopen)
  void updates?.start().catch((error) => console.error('Updates can not be checked:', plainMessage(error)))
  const taken = shortcuts.problems.map((name) => settings[name]).join()
  if (taken && taken !== memory.current.toldTaken) capture.tellTakenShortcut(settings[shortcuts.problems[0]])
  memory.change({ toldTaken: taken })
}

function createConnect(): Connect {
  const userData = app.getPath('userData')
  const otherData = process.env['CRUMBS_USER_DATA']
  const runtime = process.env['APPIMAGE'] ?? process.execPath
  const macBundle = process.platform === 'darwin' && app.isPackaged ? process.execPath.replace(/\/Contents\/MacOS\/[^/]+$/, '') : ''
  return new Connect({
    userData,
    engine,
    builtBridge: join(import.meta.dirname, '../bridge'),
    builtExtension: join(import.meta.dirname, '../extension'),
    builtSafariExtension: join(import.meta.dirname, '../extension-safari'),
    hasSafari: process.platform === 'darwin',
    builtFirefox: join(import.meta.dirname, '../firefox'),
    version: app.getVersion(),
    runtime,
    open: {
      command: macBundle ? '/usr/bin/open' : runtime,
      args: macBundle ? [...(otherData ? ['--env', `CRUMBS_USER_DATA=${otherData}`] : []), '-a', macBundle] : [...(app.isPackaged ? [] : [app.getAppPath()]), ...(app.commandLine.hasSwitch('no-sandbox') ? ['--no-sandbox'] : [])],
      env: otherData ? { CRUMBS_USER_DATA: otherData } : {}
    },
    saveForAgent: (agent, input) => untilDone(engine.saveForAgent(agent, input)),
    desktop: {
      screenPermission,
      original: async (id) => {
        const copy = await originalOf(id, 0, originalsFolder())
        await chmod(copy, 0o400)
        return copy
      },
      show: (id) => id ? navigate({ view: 'item', id }) : showLibrary(),
      capture: (target, area) => untilDone(capture.forAgent(target, area))
    },
    smallPicture: async (id) => {
      const file = engine.mediaFile('item', id)
      const small = file && (await readFile(file.path).then(smallJpeg, () => null))
      if (small) return { bytes: small, mime: 'image/jpeg' }
      const thumb = engine.mediaFile('thumb', id)
      return thumb && { bytes: await readFile(thumb.path), mime: thumb.mime }
    },
    extensionChanged: (status) => {
      if (library && !library.isDestroyed()) library.webContents.send('extension:changed', status)
    },
    actions: {
      save: (input) => capture.savePageMedia(input),
      addNote: async (id, note) => {
        const item = await engine.get(id)
        if (item) await engine.update(id, { note: item.note ? `${item.note}\n\n${note}` : note })
      },
      addToBoard: (id, boardId) => engine.addToBoard(boardId, [id]),
      createBoard: (name) => engine.createBoard(name),
      moveToBin: (id) => engine.moveToBin([id]),
      library: engine,
      coverOf: (id) => {
        const picture = smallPictureOf(id)
        return !picture.isEmpty() ? `data:image/jpeg;base64,${picture.resize({ width: 44 }).toJPEG(80).toString('base64')}` : ''
      },
      record: (wanted) => capture.recordForPage(wanted),
      openItem: (id) => navigate({ view: 'item', id }),
      chooseArea: () => void capture.open('video'),
      item: (id) => engine.get(id),
      asSaveInput: async (bytes, mime, name) => {
        if (sniffPicture(bytes)) return { kind: 'image', bytes }
        if (/^image\/(avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(mime)) return { kind: 'image', bytes: await toPng(bytes) }
        return capture.readMedia(bytes, mime, name)
      }
    }
  })
}

function untilDone<T>(work: Promise<T>): Promise<T> {
  workInProgress.add(work)
  const forget = () => void workInProgress.delete(work)
  work.then(forget, forget)
  return work
}

async function settle(): Promise<void> {
  while (workInProgress.size) await Promise.allSettled([...workInProgress])
}

function leave(): void {
  connect?.refuseAgents()
  capture?.finishForQuit()
  void untilDone(finishEdits(library))
  if (pickup) void untilDone(pickup.close())
  const deadline = new Promise((done) => setTimeout(done, QUIT_DEADLINE_MS))
  const finished = settle().then(() => engine?.close()).catch((error) => console.error('Crumbs did not close cleanly:', plainMessage(error)))
  void Promise.race([finished, deadline]).then(async () => {
    const reopens = updates ? await updates.finish(opensAgain) : opensAgain
    isSettled = true
    if (reopens) app.relaunch({ args: process.argv.slice(1).filter((word) => word !== AGENT_BACKGROUND && word !== AT_LOGIN) })
    setTimeout(() => app.exit(0), LAST_STEP_MS)
    capture?.destroy()
    for (const window of BrowserWindow.getAllWindows()) window.destroy()
    app.quit()
  })
}

if (!app.requestSingleInstanceLock({ agentBackground })) app.quit()
else {
  app.on('second-instance', (_event, _argv, _cwd, started) => {
    if (!(started as { agentBackground: boolean } | undefined)?.agentBackground) reopen()
  })
  app.on('did-become-active', () => {
    const isAskedFor = performance.now() - libraryAskedForAt < ASKED_FOR_MS
    libraryAskedForAt = -Infinity
    if (!isAskedFor && capture?.isPointerOnButton() && !library?.isFullScreen()) library?.hide()
  })
  app.on('window-all-closed', () => {})
  app.on('before-quit', (event) => {
    if (isSettled) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    if (!hasUnsavedMarks) return leave()
    void finishEdits(library).then((isSaved) => {
      if (isSaved) return leave()
      quitting = false
      opensAgain = false
      showLibrary()
    })
  })
  app.on('will-quit', () => {
    shortcuts?.release()
    connect?.stop()
    closeDecoder()
  })
  app.whenReady().then(() => {
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => app.quit())
    return start()
  }).catch((error) => {
    dialog.showErrorBox('Crumbs could not start', plainMessage(error))
    app.exit(1)
  })
}
