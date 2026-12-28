interface ChromeEvent<T extends (...args: never[]) => unknown> {
  addListener(listener: T): void
}

interface ChromePort {
  name: string
  sender?: ChromeSender
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: ChromeEvent<(message: unknown) => void>
  onDisconnect: ChromeEvent<() => void>
}

interface ChromeTab {
  id?: number
  windowId: number
  active: boolean
  title?: string
  url?: string
}

interface ChromeWindow {
  id?: number
  focused: boolean
  state?: string
  left?: number
  top?: number
  width?: number
  height?: number
}

interface ChromeSender {
  id?: string
  tab?: ChromeTab
  frameId?: number
  origin?: string
}

interface ChromeTarget {
  tabId: number
  frameIds?: number[]
  allFrames?: boolean
}

interface ChromeOrigins {
  origins: string[]
}

interface ChromeContentScript {
  id: string
  js: string[]
  matches: string[]
  allFrames: boolean
  runAt: 'document_idle'
  persistAcrossSessions: boolean
}

declare const chrome: {
  runtime: {
    id: string
    lastError?: { message?: string }
    connectNative(host: string): ChromePort
    connect(options: { name: string }): ChromePort
    getURL(path: string): string
    getBrowserInfo?(): Promise<{ name: string }>
    onConnect: ChromeEvent<(port: ChromePort) => void>
    sendMessage(message: unknown): Promise<unknown>
    onMessage: ChromeEvent<(message: unknown, sender: ChromeSender, reply: (answer: unknown) => void) => boolean | void>
    onInstalled: ChromeEvent<() => void>
    onStartup: ChromeEvent<() => void>
  }
  permissions: {
    contains(wanted: ChromeOrigins): Promise<boolean>
    request(wanted: ChromeOrigins): Promise<boolean>
    onAdded: ChromeEvent<() => void>
    onRemoved: ChromeEvent<() => void>
  }
  scripting: {
    executeScript<T, A extends unknown[] = []>(
      what: { target: ChromeTarget; files: string[] } | { target: ChromeTarget; func: () => T } | { target: ChromeTarget; world: 'MAIN'; func: (...args: A) => T; args: A }
    ): Promise<{ result?: T }[]>
    getRegisteredContentScripts(filter: { ids: string[] }): Promise<ChromeContentScript[]>
    registerContentScripts(scripts: ChromeContentScript[]): Promise<void>
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>
  }
  tabs: {
    get(tabId: number): Promise<ChromeTab>
    query(filter: { active?: boolean; currentWindow?: boolean; audible?: boolean; url?: string[] }): Promise<ChromeTab[]>
    getZoom(tabId: number): Promise<number>
    sendMessage(tabId: number, message: unknown, to: { frameId: number }): Promise<unknown>
    captureVisibleTab(windowId: number, options: { format: 'png' }): Promise<string>
    onActivated: ChromeEvent<() => void>
  }
  windows: {
    WINDOW_ID_NONE: number
    getAll(): Promise<ChromeWindow[]>
    onFocusChanged: ChromeEvent<(windowId: number) => void>
  }
}
