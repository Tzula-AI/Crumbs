import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs'
import { rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SaveInput, ScreenshotStatus } from '@shared/types'
import type { Engine } from '../engine/contract'
import { readFromFolder } from '../folders'
import { isWhole, type Screenshot, type ScreenshotFinder } from './files'

interface PickupParts {
  stateFile: string
  finder: Pick<ScreenshotFinder, 'find'>
  engine: Pick<Engine, 'save' | 'findSame' | 'binnedSizes' | 'moveToTop' | 'putOnDisk'>
  folder(): Promise<string>
  toInput(read: Awaited<ReturnType<typeof readFromFolder>>, file: Screenshot): Promise<SaveInput>
  isAlreadyCaptured(input: SaveInput, takenAt: number): Promise<boolean>
  trash(path: string): Promise<void>
  lookEveryMs?: number
  settleMs?: number
}

interface Choice {
  addsScreenshots: boolean
  trashesScreenshots: boolean
}

interface Remembered {
  since: number | null
  handled: string[]
}

const mostRemembered = 20_000
const restBetweenLooksMs = 500
const givenUpAfterMs = 60_000
const refusals = new Set(['EPERM', 'EACCES'])

export class ScreenshotPickup {
  private since: number | null
  private readonly handled: Set<string>
  private readonly unreadable = new Set<string>()
  private trashes = false
  private folder = ''
  private state: ScreenshotStatus['state'] = 'off'
  private fresh: Screenshot[] = []
  private pile: Screenshot[] = []
  private isBringingIn = false
  private done = 0
  private total = 0
  private failed = 0
  private mustLook = false
  private lookedAt = -Infinity
  private working: Promise<void> | null = null
  private watcher: FSWatcher | null = null
  private watched = ''
  private timer: NodeJS.Timeout | undefined
  private soon: NodeJS.Timeout | undefined
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly parts: PickupParts) {
    const { since, handled } = readState(parts.stateFile)
    this.since = since
    this.handled = new Set(handled)
  }

  apply({ addsScreenshots, trashesScreenshots }: Choice): void {
    this.trashes = trashesScreenshots
    if (!addsScreenshots) return this.turnOff()
    if (this.state !== 'off') return
    this.state = 'looking'
    if (this.since === null) {
      this.since = Date.now()
      this.remember()
    }
    this.timer = setInterval(() => this.look(), this.parts.lookEveryMs ?? 10_000)
    this.look()
  }

  look(): void {
    if (this.state === 'off') return
    this.mustLook = true
    this.work()
  }

  bringIn(): void {
    if (this.state !== 'ready' || this.isBringingIn || !this.pile.length) return
    this.isBringingIn = true
    this.done = 0
    this.failed = 0
    this.total = this.pile.length
    this.work()
  }

  stopBringingIn(): void {
    this.isBringingIn = false
  }

  async deleteWithFiles(ids: readonly string[] | 'all', deleteItems: () => Promise<void>): Promise<void> {
    const files = this.isOn ? await this.filesInBin(ids).catch(() => []) : []
    await deleteItems()
    for (const file of files) await this.moveToTrash(file)
  }

  status(): ScreenshotStatus {
    const { folder, state, isBringingIn, done, total, failed, pile } = this
    return { folder, state, waiting: pile.length, waitingBytes: pile.reduce((sum, { bytes }) => sum + bytes, 0), isBringingIn, done, total, failed }
  }

  async close(): Promise<void> {
    this.stop()
    await this.working
    await this.writing
  }

  private turnOff(): void {
    this.stop()
    if (this.since === null) return
    this.since = null
    this.remember()
  }

  private stop(): void {
    this.state = 'off'
    this.isBringingIn = false
    this.fresh = []
    this.pile = []
    this.folder = ''
    clearInterval(this.timer)
    clearTimeout(this.soon)
    this.stopWatching()
  }

  private get isOn(): boolean {
    return this.state !== 'off'
  }

  private work(): void {
    if (this.working) return
    clearTimeout(this.soon)
    this.working = this.workThrough()
      .catch((error: unknown) => console.error('Screenshots could not be added:', error instanceof Error ? error.message : error))
      .finally(() => {
        this.working = null
        if (this.isOn && this.mustLook) this.lookSoon()
      })
  }

  private lookSoon(): void {
    clearTimeout(this.soon)
    this.soon = setTimeout(() => this.look(), this.parts.settleMs ?? 200)
  }

  private async workThrough(): Promise<void> {
    let mayLookAtOnce = true
    while (this.isOn) {
      const isIdle = !this.fresh.length && !this.isBringingIn
      if (this.mustLook && ((isIdle && mayLookAtOnce) || performance.now() - this.lookedAt > restBetweenLooksMs)) await this.lookNow()
      const isFresh = this.fresh.length > 0
      const next = this.fresh.shift() ?? (this.isBringingIn ? this.pile[0] : undefined)
      if (!next || !this.isOn) break
      const outcome = await this.take(next)
      if (outcome === 'later') mayLookAtOnce = false
      if (isFresh) continue
      this.pile = this.pile.filter(({ key }) => key !== next.key)
      this.done++
      if (outcome === 'failed') this.failed++
      if (!this.pile.length) this.isBringingIn = false
    }
  }

  private async lookNow(): Promise<void> {
    this.mustLook = false
    this.lookedAt = performance.now()
    const folder = await this.parts.folder()
    if (!this.isOn) return
    this.folder = folder
    try {
      const found = await this.parts.finder.find(folder)
      if (!this.isOn) return
      const since = this.since ?? Infinity
      const open = found.filter(({ key, version }) => !this.handled.has(key) && !this.unreadable.has(version))
      this.fresh = open.filter(({ takenAt }) => takenAt >= since)
      this.pile = open.filter(({ takenAt }) => takenAt < since)
      this.state = 'ready'
    } catch (error) {
      if (!this.isOn) return
      this.fresh = []
      this.pile = []
      const { code } = error as NodeJS.ErrnoException
      this.state = refusals.has(code ?? '') ? 'refused' : 'ready'
      if (code !== 'ENOENT' && this.state === 'ready') throw error
    } finally {
      if (this.isOn) this.watchFolder(folder)
    }
    if (this.state === 'refused') this.isBringingIn = false
  }

  private watchFolder(folder: string): void {
    const path = existsSync(folder) ? folder : dirname(folder)
    if (this.state === 'refused') return this.stopWatching()
    if (this.watched === path && this.watcher) return
    this.stopWatching()
    try {
      const watcher = watch(path, () => this.lookSoon())
      watcher.on('error', () => this.stopWatching())
      this.watcher = watcher
      this.watched = path
    } catch {
      this.watched = ''
    }
  }

  private stopWatching(): void {
    this.watcher?.close()
    this.watcher = null
  }

  private async take(file: Screenshot): Promise<'added' | 'skipped' | 'failed' | 'later'> {
    try {
      if (!(await this.isFinished(file))) return this.takeLater(file)
      const read = await readFromFolder(file.path)
      if (!this.isOn) return 'later'
      const { engine } = this.parts
      const same = await engine.findSame(read.bytes)
      const isFresh = file.takenAt >= (this.since ?? Infinity)
      if (same && !(isFresh && same.isBinned)) {
        if (isFresh) await engine.moveToTop(same.id, file.takenAt)
        this.finish(file)
        if (!same.isBinned) await this.tidy(file)
        return 'skipped'
      }
      const input = await this.parts.toInput(read, file)
      if (!this.isOn) return 'later'
      if (await this.parts.isAlreadyCaptured(input, file.takenAt)) {
        this.finish(file)
        return 'skipped'
      }
      await engine.save({ ...input, createdAt: file.takenAt })
      this.finish(file)
      await this.tidy(file)
      return 'added'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'skipped'
      this.unreadable.add(file.version)
      return 'failed'
    }
  }

  private async isFinished(file: Screenshot): Promise<boolean> {
    const isOld = Date.now() - (await stat(file.path)).mtimeMs > givenUpAfterMs
    const whole = await isWhole(file)
    if (whole !== 'unknown') return whole || isOld
    if (isOld) return true
    await new Promise((resolve) => setTimeout(resolve, this.parts.settleMs ?? 200))
    return (await stat(file.path)).size === file.bytes
  }

  private takeLater(file: Screenshot): 'later' {
    if (file.takenAt >= (this.since ?? Infinity)) this.mustLook = true
    return 'later'
  }

  private finish({ key }: Screenshot): void {
    this.handled.add(key)
    this.remember()
  }

  private async tidy(file: Screenshot): Promise<void> {
    if (this.trashes && (await this.parts.engine.putOnDisk())) await this.moveToTrash(file)
  }

  private async filesInBin(ids: readonly string[] | 'all'): Promise<Screenshot[]> {
    const { engine, finder, folder } = this.parts
    const sizes = await engine.binnedSizes()
    const files: Screenshot[] = []
    for (const file of await finder.find(await folder())) {
      if (!sizes.has(file.bytes)) continue
      const read = await readFromFolder(file.path).catch(() => null)
      const same = read && (await engine.findSame(read.bytes))
      if (same?.isBinned && (ids === 'all' || ids.includes(same.id))) files.push(file)
    }
    return files
  }

  private async moveToTrash(file: Screenshot): Promise<void> {
    const now = await stat(file.path).catch(() => null)
    if (now?.size !== file.bytes || !file.version.endsWith(`:${now.ctimeMs}`)) return
    await this.parts.trash(file.path).catch((error: unknown) => console.error('A screenshot could not be moved to the Trash:', error instanceof Error ? error.message : error))
  }

  private remember(): void {
    this.writing = this.writing
      .then(async () => {
        const state: Remembered = { since: this.since, handled: [...this.handled].slice(-mostRemembered) }
        const draft = `${this.parts.stateFile}.new`
        await writeFile(draft, JSON.stringify(state))
        await rename(draft, this.parts.stateFile)
      })
      .catch(() => undefined)
  }
}

function readState(file: string): Remembered {
  try {
    const { since, handled } = JSON.parse(readFileSync(file, 'utf8')) as Partial<Remembered>
    return {
      since: typeof since === 'number' && Number.isFinite(since) ? since : null,
      handled: Array.isArray(handled) ? handled.filter((key) => typeof key === 'string') : []
    }
  } catch {
    return { since: null, handled: [] }
  }
}
