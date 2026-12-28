import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, nativeImage, nativeTheme, shell } from 'electron'

export const securePreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } as const

const ICON_EDGE = 256
const devServer = process.env['ELECTRON_RENDERER_URL']
const rendererRoot = pathToFileURL(join(import.meta.dirname, '../renderer/')).href

export const isOwnPage = (url: string) => url.startsWith(rendererRoot) || (!!devServer && url.startsWith(devServer))

export function openInBrowser(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

export function keepOnOwnPages(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => {
    if (!isOwnPage(event.url)) event.preventDefault()
  })
}

export function loadPage(window: BrowserWindow, page: 'library' | 'capture', hash = ''): Promise<void> {
  return devServer
    ? window.loadURL(`${devServer}/${page}.html#${hash}`)
    : window.loadFile(join(import.meta.dirname, `../renderer/${page}.html`), { hash })
}

export function createLibraryWindow(): BrowserWindow {
  const mac = process.platform === 'darwin'
  const icon = process.platform === 'linux' ? { icon: nativeImage.createFromPath(join(import.meta.dirname, '../../resources/icon.png')).resize({ width: ICON_EDGE, quality: 'best' }) } : {}
  const window = new BrowserWindow({
    ...icon,
    width: 1280, height: 820, minWidth: 760, minHeight: 520, show: false, title: 'Crumbs',
    ...(mac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 19 }, vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#171718' : '#fdfdfd', autoHideMenuBar: true }),
    webPreferences: { ...securePreferences, preload: join(import.meta.dirname, '../preload/index.cjs') }
  })
  window.once('ready-to-show', () => window.show())
  keepOnOwnPages(window)
  void loadPage(window, 'library')
  return window
}
