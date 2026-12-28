import { globalShortcut } from 'electron'
import type { Settings, ShortcutName } from '@shared/types'

export const shortcutNames = ['shortcutCapture', 'shortcutSearch', 'shortcutCopied'] as const satisfies ShortcutName[]

interface ShortcutsOptions {
  actions: Record<ShortcutName, () => void>
  problemsChanged(problems: ShortcutName[]): void
}

function claim(accelerator: string, action: () => void): boolean {
  try {
    return globalShortcut.register(accelerator, action)
  } catch {
    return false
  }
}

export class Shortcuts {
  private wanted: Pick<Settings, ShortcutName> = { shortcutCapture: '', shortcutSearch: '', shortcutCopied: '' }
  private missing: ShortcutName[] = []
  private isRecording = false

  constructor(private readonly options: ShortcutsOptions) {}

  get problems(): ShortcutName[] {
    return this.missing
  }

  apply(settings: Pick<Settings, ShortcutName>): void {
    const { shortcutCapture, shortcutSearch, shortcutCopied } = settings
    this.wanted = { shortcutCapture, shortcutSearch, shortcutCopied }
    this.claimAll()
  }

  setRecording(isRecording: boolean): void {
    if (isRecording === this.isRecording) return
    this.isRecording = isRecording
    if (isRecording) globalShortcut.unregisterAll()
    else this.claimAll()
  }

  retryMissing(): void {
    if (this.missing.length && !this.isRecording) this.claimAll()
  }

  release(): void {
    globalShortcut.unregisterAll()
  }

  private claimAll(): void {
    globalShortcut.unregisterAll()
    const missing = shortcutNames.filter((name) => this.wanted[name] && !claim(this.wanted[name], this.options.actions[name]))
    if (this.isRecording) globalShortcut.unregisterAll()
    const hasChanged = missing.join() !== this.missing.join()
    this.missing = missing
    if (hasChanged) this.options.problemsChanged(missing)
  }
}
