import type { DatabaseSync } from 'node:sqlite'
import { providerPresets } from '@shared/providers'
import type { Settings, SettingsPatch } from '@shared/types'
import type { EngineOptions, PrivateAi } from './contract'
import { transaction } from './database'

type AiChoice = Settings['aiProvider']
type AiAddress = Pick<Settings, 'aiBaseUrl' | 'aiModel' | 'embedModel'>
type AiModels = Partial<Omit<AiAddress, 'aiBaseUrl'>>
type Preferences = Omit<Settings, 'hasKey' | 'hasPrivateAi' | 'aiProvider' | keyof AiAddress>

interface StoredSettings extends Preferences {
  aiProvider: AiChoice
  changedModels: AiModels
  other: AiAddress
}

interface Key {
  value: string
  error: string
}

export const lockedKeyError = 'The saved key could not be opened. Paste it again in Settings.'

const noKey: Key = { value: '', error: '' }
const noAddress: AiAddress = { aiBaseUrl: '', aiModel: '', embedModel: '' }
const defaults: StoredSettings = {
  aiEnabled: true,
  aiProvider: 'not-chosen',
  changedModels: {},
  other: noAddress,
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
const keylessHosts = ['localhost', '127.0.0.1']
const shortcutNames = ['shortcutCapture', 'shortcutArea', 'shortcutSearch'] as const

export class SettingsStore {
  private openedKey: Key | null = null

  constructor(
    private readonly db: DatabaseSync,
    private readonly secrets: EngineOptions['secrets'],
    private readonly privateAi: PrivateAi | undefined
  ) {}

  read(): Settings {
    const { changedModels, other, ...preferences } = this.stored()
    const { value, error } = this.key()
    return {
      ...preferences,
      ...this.addressOf(preferences.aiProvider, changedModels, other),
      hasPrivateAi: this.privateAi !== undefined,
      hasKey: value !== '' || error !== ''
    }
  }

  key(): Key {
    this.openedKey ??= this.openKey(this.stored().aiProvider)
    return this.openedKey
  }

  missingForAi(): string {
    const { aiProvider, aiBaseUrl, hasKey } = this.read()
    if (aiProvider === 'not-chosen') return 'Choose an AI service first.'
    const needsKey = !keylessHosts.includes(new URL(aiBaseUrl).hostname)
    return needsKey && !hasKey ? 'Add a key first.' : ''
  }

  openKeyAgain(): void {
    this.openedKey = null
  }

  update(patch: SettingsPatch): Settings {
    const current = this.stored()
    const aiProvider = this.validProvider(patch.aiProvider ?? current.aiProvider)
    const next: StoredSettings = { ...current, ...validPreferences(patch), aiProvider }
    if (aiProvider !== current.aiProvider) next.changedModels = {}
    this.changeAddress(next, patch)

    const shortcuts = shortcutNames.map((name) => next[name].toLowerCase())
    if (new Set(shortcuts).size < shortcuts.length) throw new Error('This shortcut is already in use.')

    const newKey = typeof patch.aiKey === 'string' ? patch.aiKey.trim() : null
    if (newKey && aiProvider === 'not-chosen') throw new Error('Choose an AI service first.')
    if (newKey && aiProvider === 'private') throw new Error('The private setup already has its key.')
    const sealedKey = newKey ? this.secrets.encrypt(validKey(newKey)) : null
    const hasMoved = originOf(next.other.aiBaseUrl) !== originOf(current.other.aiBaseUrl)

    transaction(this.db, () => {
      this.write('preferences', JSON.stringify(next))
      if (hasMoved) this.forgetKey('other')
      if (sealedKey) this.write(keyName(aiProvider), sealedKey)
      else if (newKey === '') this.forgetKey(aiProvider)
    })
    this.openedKey = null
    return this.read()
  }

  private changeAddress(next: StoredSettings, patch: SettingsPatch): void {
    const { aiProvider } = next
    const models = validModels(patch)
    if (aiProvider === 'other') {
      next.other = { ...next.other, ...models }
      if (patch.aiBaseUrl !== undefined) next.other.aiBaseUrl = validBaseUrl(patch.aiBaseUrl)
      if (!next.other.aiBaseUrl) throw new Error('Enter a web address for the AI service.')
      if (!next.other.aiModel) throw new Error('Enter a model name.')
      return
    }
    const { aiBaseUrl } = this.addressOf(aiProvider, {}, noAddress)
    if (patch.aiBaseUrl !== undefined && patch.aiBaseUrl !== aiBaseUrl) {
      throw new Error('The address of this service can not be changed.')
    }
    if (aiProvider === 'anthropic' && models.embedModel) throw new Error('Anthropic has no embedding models.')
    if (aiProvider !== 'not-chosen') next.changedModels = { ...next.changedModels, ...models }
  }

  private addressOf(provider: AiChoice, changedModels: AiModels, other: AiAddress): AiAddress {
    if (provider === 'not-chosen') return noAddress
    if (provider === 'other') return other
    const source = provider === 'private' ? this.privateAi! : providerPresets[provider]
    return { aiBaseUrl: source.baseUrl, aiModel: source.model, embedModel: source.embedModel, ...changedModels }
  }

  private validProvider(provider: AiChoice): AiChoice {
    if (provider === 'private' && !this.privateAi) throw new Error('There is no private setup on this computer.')
    const isKnown = ['not-chosen', 'other', 'private'].includes(provider) || Object.hasOwn(providerPresets, provider)
    if (!isKnown) throw new Error('This setting could not be saved.')
    return provider
  }

  private openKey(provider: AiChoice): Key {
    if (provider === 'not-chosen') return noKey
    if (provider === 'private') return { value: this.privateAi!.key, error: '' }
    const fromEnvironment = process.env.CRUMBS_AI_KEY?.trim()
    if (fromEnvironment) return { value: fromEnvironment, error: '' }
    const row = this.db.prepare('SELECT value FROM settings WHERE name = ?').get(keyName(provider)) as
      | { value: Uint8Array }
      | undefined
    if (!row) return noKey
    try {
      const value = this.secrets.decrypt(row.value)
      if (value) return { value, error: '' }
    } catch {}
    return { value: '', error: lockedKeyError }
  }

  private stored(): StoredSettings {
    const row = this.db.prepare(`SELECT value FROM settings WHERE name = 'preferences'`).get() as { value: string } | undefined
    const stored = row ? { ...defaults, ...(JSON.parse(row.value) as Partial<StoredSettings>) } : defaults
    if (stored.aiProvider !== 'private' && stored.aiProvider !== 'not-chosen') return stored
    return { ...stored, aiProvider: this.privateAi ? 'private' : 'not-chosen' }
  }

  private write(name: string, value: string | Uint8Array): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)').run(name, value)
  }

  private forgetKey(provider: AiChoice): void {
    this.db.prepare('DELETE FROM settings WHERE name = ?').run(keyName(provider))
  }
}

function keyName(provider: AiChoice): string {
  return `aiKey:${provider}`
}

function originOf(address: string): string {
  return URL.parse(address)?.origin ?? ''
}

function validPreferences(patch: SettingsPatch): Partial<Preferences> {
  const result: Partial<Preferences> = {}
  for (const name of ['aiEnabled', 'showButton', 'openAtLogin'] as const) {
    const value = patch[name]
    if (value === undefined) continue
    if (typeof value !== 'boolean') throw new Error('This setting could not be saved.')
    result[name] = value
  }
  for (const name of shortcutNames) {
    const value = patch[name]
    if (value === undefined) continue
    if (typeof value !== 'string' || !isShortcut(value)) throw new Error('This shortcut can not be used.')
    result[name] = value
  }
  if (patch.theme !== undefined) {
    if (!['system', 'light', 'dark'].includes(patch.theme)) throw new Error('This setting could not be saved.')
    result.theme = patch.theme
  }
  return result
}

function validModels(patch: SettingsPatch): AiModels {
  const result: AiModels = {}
  for (const name of ['aiModel', 'embedModel'] as const) {
    const value = patch[name]
    if (value === undefined) continue
    if (typeof value !== 'string') throw new Error('Enter a model name.')
    const model = value.trim()
    const isNoEmbedding = name === 'embedModel' && model === ''
    if (!isNoEmbedding && !/^\S{1,200}$/.test(model)) throw new Error('Enter a model name.')
    result[name] = model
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
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('Enter a web address for the AI service.')
  }
  return url.href.replace(/\/+$/, '')
}

function validKey(value: string): string {
  if (!/^[\x21-\x7e]+$/.test(value)) throw new Error('This key does not look right.')
  return value
}
