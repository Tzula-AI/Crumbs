import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { BrowserWindow, session, type Session } from 'electron'
import type { InstalledModels, LocalReader, PicturePart } from '../engine/contract'
import { downloadAll } from './download'
import { installedIn, markVerified } from './installed'
import { modelFiles, modelVersions } from './manifest'

export const readerScheme = 'crumbs-reader'

interface ReaderPlaces {
  models: string
  runtime: string
  page: string
}

const origin = `${readerScheme}://page`
const pictureLimitMs = 90_000
const wordsLimitMs = 30_000
const closeAfterMs = 90_000
const pageHeaders = {
  'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff'
}
const types: Record<string, string> = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json' }

export class OnDeviceReader implements LocalReader {
  readonly versions = modelVersions
  readonly downloadBytes = modelFiles.reduce((sum, { bytes }) => sum + bytes, 0)
  private window: Promise<BrowserWindow> | null = null
  private closing: NodeJS.Timeout | null = null
  private working = 0
  private isolated: Session | null = null
  private readonly pictures = new Map<string, Uint8Array>()

  constructor(
    private readonly places: ReaderPlaces,
    private readonly fetcher: typeof fetch
  ) {}

  installed(): Promise<InstalledModels> {
    return installedIn(this.places.models)
  }

  async install(received: (bytes: number) => void, stopped: AbortSignal): Promise<void> {
    await downloadAll({ dir: this.places.models, files: modelFiles, fetcher: this.fetcher, stopped, received })
    await markVerified(this.places.models)
    this.close()
  }

  async uninstall(): Promise<void> {
    this.close()
    await rm(this.places.models, { recursive: true, force: true })
  }

  async lookAt(bytes: Uint8Array): Promise<Float32Array> {
    return Float32Array.from(await this.askAbout<number[]>('lookAt', bytes))
  }

  async lookAtParts(bytes: Uint8Array): Promise<PicturePart[]> {
    const parts = await this.askAbout<{ area: PicturePart['area']; vector: number[] }[]>('lookAtParts', bytes)
    return parts.map(({ area, vector }) => ({ area, vector: Float32Array.from(vector) }))
  }

  readWords(bytes: Uint8Array): Promise<string> {
    return this.askAbout<string>('readWords', bytes)
  }

  async embedText(words: string): Promise<Float32Array> {
    return Float32Array.from(await this.ask<number[]>(`embedText(${JSON.stringify(words)})`, wordsLimitMs))
  }

  async embedPassages(passages: readonly string[]): Promise<Float32Array[]> {
    const vectors = await this.ask<number[][]>(`embedPassages(${JSON.stringify(passages)})`, wordsLimitMs)
    return vectors.map((vector) => Float32Array.from(vector))
  }

  async embedSearch(words: string): Promise<Float32Array> {
    return Float32Array.from(await this.ask<number[]>(`embedSearch(${JSON.stringify(words)})`, wordsLimitMs))
  }

  close(): void {
    clearTimeout(this.closing ?? undefined)
    const { window } = this
    this.window = null
    void window?.then((open) => open.destroy()).catch(() => undefined)
  }

  private async askAbout<T>(question: 'lookAt' | 'lookAtParts' | 'readWords', bytes: Uint8Array): Promise<T> {
    const id = randomUUID()
    this.pictures.set(id, bytes)
    try {
      return await this.ask<T>(`${question}('/picture/${id}')`, pictureLimitMs)
    } finally {
      this.pictures.delete(id)
    }
  }

  private async ask<T>(question: string, limitMs: number): Promise<T> {
    clearTimeout(this.closing ?? undefined)
    this.working++
    const { promise: failed, reject } = Promise.withResolvers<never>()
    const limit = setTimeout(() => {
      reject(new Error('Reading took too long.'))
      this.close()
    }, limitMs)
    try {
      const opening = (this.window ??= this.openWindow())
      const window = await Promise.race([opening, failed])
      window.once('closed', () => {
        if (this.window === opening) this.window = null
        reject(new Error('Reading was stopped.'))
      })
      return (await Promise.race([window.webContents.executeJavaScript(`reader.${question}`), failed])) as T
    } finally {
      clearTimeout(limit)
      if (--this.working === 0) {
        this.closing = setTimeout(() => this.close(), closeAfterMs)
        this.closing.unref()
      }
    }
  }

  private async openWindow(): Promise<BrowserWindow> {
    const window = new BrowserWindow({
      show: false,
      webPreferences: { session: this.isolatedSession(), sandbox: true, contextIsolation: true, backgroundThrottling: false }
    })
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('render-process-gone', () => window.destroy())
    await window.loadURL(`${origin}/`)
    return window
  }

  private isolatedSession(): Session {
    if (this.isolated) return this.isolated
    const isolated = session.fromPartition('crumbs-reader')
    isolated.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !url.startsWith(`${origin}/`) && !url.startsWith(`blob:${origin}/`) }))
    isolated.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    isolated.setPermissionCheckHandler(() => false)
    isolated.protocol.handle(readerScheme, (request) => this.serve(new URL(request.url).pathname))
    this.isolated = isolated
    return isolated
  }

  private serve(path: string): Response {
    const [, folder, name = ''] = /^\/(?:([\w-]+)\/)?([\w.-]*)$/.exec(path) ?? []
    const picture = folder === 'picture' && this.pictures.get(name)
    if (picture) return new Response(new Uint8Array(picture), { headers: pageHeaders })
    if (path === '/reader-page.js') return this.file(this.places.page)
    if (path === '/') {
      return new Response('<!doctype html><meta charset="utf-8"><script type="module" src="/reader-page.js"></script>', {
        headers: { ...pageHeaders, 'content-type': 'text/html; charset=utf-8' }
      })
    }
    if ((folder === 'runtime' || folder === 'models') && /^\w/.test(name)) return this.file(join(this.places[folder], name))
    return new Response(null, { status: 404, headers: pageHeaders })
  }

  private file(path: string): Response {
    const body = Readable.toWeb(createReadStream(path)) as ReadableStream
    return new Response(body, { headers: { ...pageHeaders, 'content-type': types[path.split('.').at(-1)!] ?? 'application/octet-stream' } })
  }
}
