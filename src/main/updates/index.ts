import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdatesApi, UpdateStatus } from '@shared/updates'
import { downloadAll, sha256Of } from '../local/download'
import type { Installer, Remove } from './install'
import { expectedHash, newerRelease, type Computer, type Release } from './release'
import { isNewer } from './version'

const FIRST_CHECK_MS = 10_000
const CHECK_EVERY_MS = 6 * 3600_000
const TELL_EVERY_MS = 250
const damaged = 'The download was damaged. Try again.'

export interface UpdatesOptions {
  dir: string
  api: string
  currentVersion: string
  computer: Computer
  checksByItself: boolean
  fetcher: typeof fetch
  installer: Installer
  remove: Remove
  changed(status: UpdateStatus): void
  showFile(path: string): void
  quit(): void
  retryAfterMs?: readonly number[]
}

export class Updates implements Omit<UpdatesApi, 'onUpdateChange'> {
  private status: UpdateStatus
  private release: Release | null = null
  private sha256 = ''
  private stopping = new AbortController()
  private looking: Promise<Release | null> | null = null
  private isInstalling = false

  constructor(private readonly options: UpdatesOptions) {
    this.status = { currentVersion: options.currentVersion, newVersion: '', state: 'idle', receivedBytes: 0, totalBytes: 0, advice: '', problem: '' }
  }

  async start(): Promise<void> {
    const { currentVersion, installer, checksByItself } = this.options
    const tried = await readFile(this.attempt, 'utf8').catch(() => '')
    if (tried && tried !== currentVersion) this.change({ problem: this.notInstalled(tried) })
    await this.removeExcept((name) => isNewer(name, currentVersion))
    await installer.cleanUp().catch((error) => console.error('Files of the last update stay:', error))
    if (!checksByItself) return
    const check = () => void this.look(false)
    setTimeout(check, FIRST_CHECK_MS).unref()
    setInterval(check, CHECK_EVERY_MS).unref()
  }

  async updateStatus(): Promise<UpdateStatus> {
    return this.status
  }

  checkForUpdate(): Promise<UpdateStatus> {
    return this.look(true)
  }

  async look(isAskedFor: boolean): Promise<UpdateStatus> {
    if (this.isBusy) return this.status
    if (isAskedFor) this.change({ state: 'checking', problem: '' })
    const { fetcher, api, currentVersion, computer } = this.options
    this.looking ??= newerRelease(fetcher, api, currentVersion, computer).finally(() => { this.looking = null })
    try {
      const release = await this.looking
      if (this.isBusy) return this.status
      this.release = release
      if (release) this.change({ state: 'available', newVersion: release.version, totalBytes: release.file.bytes })
      else if (this.status.state !== 'idle') this.change({ state: 'newest', newVersion: '' })
    } catch (error) {
      if (isAskedFor && !this.isBusy) this.change({ state: this.release ? 'available' : 'idle', problem: messageOf(error) })
    }
    return this.status
  }

  async downloadUpdate(): Promise<UpdateStatus> {
    const { release } = this
    if (!release || this.status.state !== 'available') return this.status
    this.stopping = new AbortController()
    const { signal } = this.stopping
    const { dir, fetcher, installer, retryAfterMs } = this.options
    this.change({ state: 'downloading', problem: '', receivedBytes: 0, totalBytes: release.file.bytes })
    try {
      await this.removeExcept((name) => name === release.version)
      this.sha256 = await expectedHash(fetcher, release, signal)
      const files = [{ ...release.file, sha256: this.sha256 }]
      await downloadAll({ dir: join(dir, release.version), files, fetcher, stopped: signal, received: this.progress(), retryAfterMs })
      await this.requireIntact(release)
      const advice = await installer.advice()
      signal.throwIfAborted()
      this.change({ state: advice ? 'by-hand' : 'ready', advice, receivedBytes: release.file.bytes })
    } catch (error) {
      if (signal.aborted) await this.removeExcept(() => false)
      this.change({ state: 'available', problem: signal.aborted ? '' : messageOf(error) })
    }
    return this.status
  }

  async cancelUpdate(): Promise<UpdateStatus> {
    if (this.status.state === 'downloading') this.stopping.abort()
    return this.status
  }

  async showUpdate(): Promise<UpdateStatus> {
    if (this.release && this.status.state === 'by-hand') this.options.showFile(this.fileOf(this.release))
    return this.status
  }

  async restartToUpdate(): Promise<UpdateStatus> {
    const { release } = this
    if (!release || this.status.state !== 'ready') return this.status
    this.change({ state: 'installing', problem: '' })
    try {
      await this.requireIntact(release)
      await this.options.installer.prepare(this.fileOf(release), release.version)
      await writeFile(this.attempt, release.version)
      this.isInstalling = true
      this.options.quit()
    } catch (error) {
      console.error('The update could not be prepared:', error)
      await this.removeExcept(() => false)
      this.change({ state: 'available', problem: this.notInstalled(release.version) })
    }
    return this.status
  }

  async finish(opensAgain: boolean): Promise<boolean> {
    if (!this.isInstalling) return opensAgain
    try {
      await this.options.installer.finish()
      return false
    } catch (error) {
      console.error('The update could not be installed:', error)
      return true
    }
  }

  private get isBusy(): boolean {
    return ['downloading', 'ready', 'by-hand', 'installing'].includes(this.status.state)
  }

  private get attempt(): string {
    return join(this.options.dir, 'attempt')
  }

  private notInstalled(version: string): string {
    return `Crumbs ${version} could not be installed. You still have ${this.options.currentVersion}.`
  }

  private fileOf(release: Release): string {
    return join(this.options.dir, release.version, release.file.name)
  }

  private async requireIntact(release: Release): Promise<void> {
    const path = this.fileOf(release)
    if ((await sha256Of(path)) === this.sha256) return
    await rm(path, { force: true })
    throw new Error(damaged)
  }

  private async removeExcept(keeps: (name: string) => boolean): Promise<void> {
    const { dir, remove } = this.options
    await mkdir(dir, { recursive: true })
    for (const name of await readdir(dir)) if (!keeps(name)) await remove(join(dir, name))
  }

  private progress(): (bytes: number) => void {
    let toldAt = 0
    return (receivedBytes) => {
      if (Date.now() - toldAt < TELL_EVERY_MS) return
      toldAt = Date.now()
      this.change({ receivedBytes })
    }
  }

  private change(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...patch }
    this.options.changed(this.status)
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error && /^[A-Z].*\.$/.test(error.message) ? error.message : 'The download stopped. Check your connection and try again.'
}
