import { connectSafari, isSafari } from './safari'
import { HOST_NAME, Line, NOT_OPEN, type Handlers, type Hello } from '@shared/bridge'

export type State = 'missing' | 'off' | 'closed' | 'ready'

const FIRST_NEWS_MS = 3000
const SAFARI_RETRY_MS = 10_000

export const mayReadPages = () => chrome.permissions.contains({ origins: ['<all_urls>'] })

async function browserName(): Promise<string> {
  if (isSafari) return 'Safari'
  const info = await chrome.runtime.getBrowserInfo?.()
  if (info) return info.name
  const { brands = [] } = (navigator as { userAgentData?: { brands: { brand: string }[] } }).userAgentData ?? {}
  return brands.map(({ brand }) => brand).find((name) => !/not.*brand/i.test(name) && name !== 'Chromium') ?? 'Chromium'
}

export class Connection {
  private port: ChromePort | null = null
  private line: Line | null = null
  private state: State = 'missing'
  private news = Promise.withResolvers<void>()

  constructor(private readonly handlers: Handlers) {}

  async currentState(): Promise<State> {
    this.connect()
    await this.settled()
    return this.state
  }

  async ready(): Promise<Line> {
    if ((await this.currentState()) !== 'ready' || !this.line) throw new Error(NOT_OPEN)
    return this.line
  }

  openApp(): void {
    this.connect()
    this.port?.postMessage({ tell: 'open-app' })
  }

  connect(): void {
    if (this.port) return
    this.news = Promise.withResolvers<void>()
    const port = isSafari ? connectSafari() : chrome.runtime.connectNative(HOST_NAME)
    this.port = port
    port.onMessage.addListener((message) => this.receive(port, message))
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError
      this.port = null
      this.become('missing')
      if (isSafari) setTimeout(() => this.connect(), SAFARI_RETRY_MS)
    })
  }

  private settled(): Promise<unknown> {
    return Promise.race([this.news.promise, new Promise((done) => setTimeout(done, FIRST_NEWS_MS))])
  }

  private receive(port: ChromePort, message: unknown): void {
    if (typeof message === 'object' && message !== null && 'tell' in message && message.tell === 'app' && 'with' in message) {
      const { isOpen } = message.with as { isOpen: boolean }
      if (isOpen) void this.greet(port)
      else this.become('closed')
      return
    }
    this.line?.receive(message)
  }

  private async greet(port: ChromePort): Promise<void> {
    const line = new Line({ send: (message) => port.postMessage(message) }, this.handlers)
    this.line = line
    try {
      await line.ask('hello', { role: 'extension', browser: await browserName(), canReadPages: await mayReadPages() } satisfies Hello)
      if (this.line === line) this.become('ready')
    } catch {
      if (this.line === line) this.become('off')
    }
  }

  private become(state: State): void {
    this.state = state
    if (state !== 'ready') {
      this.line?.close()
      this.line = null
    }
    this.news.resolve()
  }
}
