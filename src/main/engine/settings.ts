import type { DatabaseSync } from 'node:sqlite'
import type { Settings, SettingsPatch } from '@shared/types'
import type { EngineOptions } from './contract'
import { transaction } from './database'

type StoredSettings = Omit<Settings, 'hasKey'>

interface Key {
  value: string
  error: string
}

export const lockedKeyError = 'The saved key could not be opened. Paste it again in Settings.'

const defaults: StoredSettings = {
  aiEnabled: true,
  aiBaseUrl: 'https://ai.example.com/v1',
  aiModel: 'anthropic/claude-haiku-5-5',
  embedModel: 'embed',
  shortcutCapture: 'Alt+Shift+S',
  shortcutArea: 'Alt+Shift+A',
  shortcutSearch: 'Alt+Shift+F',
  showButton: true,
  openAtLogin: false,
  theme: 'system'
}

const modifierPattern =
  /^(Command|Cmd|Control|Ctrl|CommandOrControl|CmdOrCtrl|Alt|Option|AltGr|Shift|Super|Meta)$/i
const keyPattern =
  /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|[)!@#$%^&*(:;<,>.?/~`{}[\]|\\"'=_-]|Plus|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|num[0-9]|numdec|numadd|numsub|nummult|numdiv)$/i
const shortcutNames = ['shortcutCapture', 'shortcutArea', 'shortcutSearch'] as const

export class SettingsStore {
  private openedKey: Key | null = null

  constructor(
    private readonly db: DatabaseSync,
    private readonly secrets: EngineOptions['secrets']
  ) {}

  read(): Settings {
    const { value, error } = this.key()
    return { ...this.stored(), hasKey: value !== '' || error !== '' }
  }

  key(): Key {
    const fromEnvironment = process.env.MAGPIE_AI_KEY?.trim()
    if (fromEnvironment) return { value: fromEnvironment, error: '' }
    this.openedKey ??= this.openStoredKey()
    return this.openedKey
  }

  openKeyAgain(): void {
    this.openedKey = null
  }

  update(patch: SettingsPatch): Settings {
    const { aiKey, ...changes } = patch
    const next = { ...this.stored(), ...validated(changes) }
    const shortcuts = shortcutNames.map((name) => next[name].toLowerCase())
    if (new Set(shortcuts).size < shortcuts.length) throw new Error('This shortcut is already in use.')
    const sealedKey = typeof aiKey === 'string' && aiKey.trim() ? this.secrets.encrypt(validKey(aiKey)) : null

    transaction(this.db, () => {
      this.write('preferences', JSON.stringify(next))
      if (sealedKey) this.write('aiKey', sealedKey)
      else if (typeof aiKey === 'string') this.db.prepare(`DELETE FROM settings WHERE name = 'aiKey'`).run()
    })
    this.openedKey = null
    return this.read()
  }

  private openStoredKey(): Key {
    const row = this.db.prepare(`SELECT value FROM settings WHERE name = 'aiKey'`).get() as { value: Uint8Array } | undefined
    if (!row) return { value: '', error: '' }
    try {
      const value = this.secrets.decrypt(row.value)
      if (value) return { value, error: '' }
    } catch {}
    return { value: '', error: lockedKeyError }
  }

  private stored(): StoredSettings {
    const row = this.db.prepare(`SELECT value FROM settings WHERE name = 'preferences'`).get() as { value: string } | undefined
    return row ? { ...defaults, ...(JSON.parse(row.value) as Partial<StoredSettings>) } : defaults
  }

  private write(name: string, value: string | Uint8Array): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)').run(name, value)
  }
}

function validated(changes: Partial<StoredSettings>): Partial<StoredSettings> {
  const result: Partial<StoredSettings> = {}
  for (const name of ['aiEnabled', 'showButton', 'openAtLogin'] as const) {
    const value = changes[name]
    if (value === undefined) continue
    if (typeof value !== 'boolean') throw new Error('This setting could not be saved.')
    result[name] = value
  }
  for (const name of ['aiModel', 'embedModel'] as const) {
    const value = changes[name]
    if (value === undefined) continue
    if (typeof value !== 'string' || !/^\S{1,200}$/.test(value.trim())) throw new Error('Enter a model name.')
    result[name] = value.trim()
  }
  for (const name of shortcutNames) {
    const value = changes[name]
    if (value === undefined) continue
    if (typeof value !== 'string' || !isShortcut(value)) throw new Error('This shortcut can not be used.')
    result[name] = value
  }
  if (changes.aiBaseUrl !== undefined) result.aiBaseUrl = validBaseUrl(changes.aiBaseUrl)
  if (changes.theme !== undefined) {
    if (!['system', 'light', 'dark'].includes(changes.theme)) throw new Error('This setting could not be saved.')
    result.theme = changes.theme
  }
  return result
}

function isShortcut(value: string): boolean {
  const parts = value.split('+')
  const key = parts.pop() ?? ''
  const isFunctionKey = /^F\d+$/i.test(key)
  return keyPattern.test(key) && parts.every((part) => modifierPattern.test(part)) && (parts.length > 0 || isFunctionKey)
}

function validBaseUrl(value: unknown): string {
  const url = typeof value === 'string' ? URL.parse(value.trim()) : null
  if (!url || !/^https?:$/.test(url.protocol)) throw new Error('Enter a web address for the AI service.')
  return url.href.replace(/\/+$/, '')
}

function validKey(value: string): string {
  const key = value.trim()
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('This key does not look right.')
  return key
}
