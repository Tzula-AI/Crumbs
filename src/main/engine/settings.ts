import type { DatabaseSync } from 'node:sqlite'
import { providerPresets, type SignInProvider } from '@shared/providers'
import type { Settings, SettingsPatch } from '@shared/types'
import type { EngineOptions, PrivateAi } from './contract'
import { transaction } from './database'

type AiChoice = Settings['aiProvider']
type AiAddress = Pick<Settings, 'aiBaseUrl' | 'aiModel' | 'embedModel'>
type AiModels = Partial<Omit<AiAddress, 'aiBaseUrl'>>
type AiAccess = Settings['aiAccess']
type Preferences = Omit<
  Settings,
  'hasKey' | 'hasPrivateAi' | 'localSearch' | 'aiProvider' | 'aiAccess' | 'aiAccountName' | keyof AiAddress
>

interface StoredSettings extends Preferences {
  aiProvider: AiChoice
  chosenAccess: Partial<Record<AiChoice, AiAccess>>
  changedModels: AiModels
  other: AiAddress
  wantsLocalSearch: boolean
}

export type EngineSettings = Omit<Settings, 'localSearch'>

export interface Credential {
  key: string
  chatGpt: boolean
  error: string
}

export interface ChatGptAccount {
  clientId: string
  email: string
  accessToken: string
  refreshToken: string
  expiresAt: number
  renewsAfter?: number
  model: string
}

export interface ChatGptRegistration {
  clientId: string
  subject: string
  needsConsent: boolean
}

interface OpenRouterAccount {
  key: string
}

const lockedKeyError = 'The saved key could not be opened. Paste it again in Settings.'
const lockedAccountError = 'The saved sign-in could not be opened. Sign in again in Settings.'
export const signInAgainError = 'Sign in to ChatGPT again.'
export const usageLimitError = 'Your ChatGPT usage limit is reached. Manage it in ChatGPT.'
export const recoverableErrors = [lockedKeyError, lockedAccountError, signInAgainError, usageLimitError]

const noAddress: AiAddress = { aiBaseUrl: '', aiModel: '', embedModel: '' }
const defaults: StoredSettings = {
  aiEnabled: true,
  aiProvider: 'not-chosen',
  chosenAccess: {},
  changedModels: {},
  other: noAddress,
  wantsLocalSearch: false,
  shortcutCapture: 'CommandOrControl+Shift+1',
  shortcutSearch: 'Alt+Shift+F',
  shortcutCopied: 'CommandOrControl+Shift+2',
  showButton: true,
  playsSound: true,
  openAtLogin: false,
  agentAccess: 'off',
  agentCapture: false,
  sendsToAntigravity: false,
  hasFinishedSetup: false,
  theme: 'system',
  addsScreenshots: false,
  trashesScreenshots: false
}

const modifierPattern =
  /^(Command|Cmd|Control|Ctrl|CommandOrControl|CmdOrCtrl|Alt|Option|AltGr|Shift|Super|Meta)$/i
const keyPattern =
  /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|[)!@#$%^&*(:;<,>.?/~`{}[\]|\\"'=_-]|Plus|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|num[0-9]|numdec|numadd|numsub|nummult|numdiv)$/i
const keylessHosts = ['localhost', '127.0.0.1']
const registrationName = 'registration:openai'
const shortcutNames = ['shortcutCapture', 'shortcutSearch', 'shortcutCopied'] as const

export class SettingsStore {
  private readonly openedSecrets = new Map<string, string | null>()

  constructor(
    private readonly db: DatabaseSync,
    private readonly secrets: EngineOptions['secrets'],
    private readonly privateAi: PrivateAi | undefined
  ) {}

  read(): EngineSettings {
    const { changedModels, other, chosenAccess, wantsLocalSearch, ...preferences } = this.stored()
    const { aiProvider } = preferences
    const aiAccess = this.accessFor(aiProvider, chosenAccess)
    return {
      ...preferences,
      ...this.addressOf(aiProvider, aiAccess, changedModels, other),
      aiAccess,
      aiAccountName: this.accountName(aiProvider),
      hasPrivateAi: this.privateAi !== undefined,
      hasKey: this.hasKey(aiProvider)
    }
  }

  credential(): Credential {
    const { aiProvider, chosenAccess } = this.stored()
    if (this.accessFor(aiProvider, chosenAccess) === 'account') return this.accountCredential(aiProvider)
    if (aiProvider === 'private') return { key: this.privateAi!.key, chatGpt: false, error: '' }
    if (!this.hasKey(aiProvider)) return { key: '', chatGpt: false, error: '' }
    const key = keyFromEnvironment()
    if (key) return { key, chatGpt: false, error: '' }
    const savedKey = this.openSecret(keyName(aiProvider))
    return { key: savedKey ?? '', chatGpt: false, error: savedKey === '' ? lockedKeyError : '' }
  }

  missingForAi(): string {
    const { aiProvider, aiAccess, aiBaseUrl, hasKey } = this.read()
    if (aiProvider === 'not-chosen') return 'Choose an AI service first.'
    const isReady = aiAccess === 'account' || hasKey || keylessHosts.includes(new URL(aiBaseUrl).hostname)
    if (isReady) return ''
    return canSignIn(aiProvider) ? 'Sign in or add a key first.' : 'Add a key first.'
  }

  openSecretsAgain(): void {
    this.openedSecrets.clear()
  }

  chatGptAccount(): ChatGptAccount | null {
    return this.openJson<ChatGptAccount>(accountName('openai'))
  }

  useAccount(provider: SignInProvider, account: ChatGptAccount | OpenRouterAccount): void {
    const current = this.stored()
    transaction(this.db, () => {
      this.saveSecret(accountName(provider), JSON.stringify(account))
      this.savePreferences({
        ...current,
        aiProvider: provider,
        chosenAccess: { ...current.chosenAccess, [provider]: 'account' },
        changedModels: {}
      })
    })
  }

  changeChatGptAccount(usedRefreshToken: string, changes: Partial<ChatGptAccount>): void {
    const account = this.chatGptAccount()
    if (account?.refreshToken !== usedRefreshToken) return
    this.saveSecret(accountName('openai'), JSON.stringify({ ...account, ...changes }))
  }

  forgetAccount(provider: SignInProvider): void {
    this.forgetSecret(accountName(provider))
    const current = this.stored()
    if (current.aiProvider === provider) this.savePreferences({ ...current, changedModels: {} })
  }

  registration(): ChatGptRegistration | null {
    return this.openJson<ChatGptRegistration>(registrationName)
  }

  saveRegistration(registration: ChatGptRegistration | null): void {
    if (registration) this.saveSecret(registrationName, JSON.stringify(registration))
    else this.forgetSecret(registrationName)
  }

  agentHostId(create: () => string): string {
    const known = this.db.prepare(`SELECT value FROM settings WHERE name = 'agentHostId'`).get() as { value: string } | undefined
    if (known) return known.value
    const id = create()
    this.write('agentHostId', id)
    return id
  }

  wantsLocalSearch(): boolean {
    return this.stored().wantsLocalSearch
  }

  setWantsLocalSearch(wantsLocalSearch: boolean): void {
    this.savePreferences({ ...this.stored(), wantsLocalSearch })
  }

  update(patch: SettingsPatch): EngineSettings {
    const current = this.stored()
    const aiProvider = this.validProvider(patch.aiProvider ?? current.aiProvider)
    const next: StoredSettings = { ...current, ...validPreferences(patch), aiProvider }

    const newKey = typeof patch.aiKey === 'string' ? patch.aiKey.trim() : null
    if (newKey && aiProvider === 'not-chosen') throw new Error('Choose an AI service first.')
    if (newKey && aiProvider === 'private') throw new Error('The private setup already has its key.')
    const checkedKey = newKey && validKey(newKey)

    const accessBefore = this.accessFor(aiProvider, current.chosenAccess)
    const access = this.validAccess(patch.aiAccess, aiProvider, accessBefore, Boolean(newKey))
    if (patch.aiAccess !== undefined) next.chosenAccess = { ...current.chosenAccess, [aiProvider]: access }
    if (aiProvider !== current.aiProvider || access !== accessBefore) next.changedModels = {}
    this.changeAddress(next, access, patch)

    const shortcuts = shortcutNames.map((name) => next[name].toLowerCase()).filter(Boolean)
    if (new Set(shortcuts).size < shortcuts.length) throw new Error('This shortcut is already in use.')

    const hasMoved = originOf(next.other.aiBaseUrl) !== originOf(current.other.aiBaseUrl)
    transaction(this.db, () => {
      this.savePreferences(next)
      if (hasMoved) this.forgetSecret(keyName('other'))
      if (checkedKey) this.saveSecret(keyName(aiProvider), checkedKey)
      else if (newKey === '') this.forgetSecret(keyName(aiProvider))
    })
    return this.read()
  }

  private changeAddress(next: StoredSettings, access: AiAccess, patch: SettingsPatch): void {
    const { aiProvider } = next
    const models = validModels(patch)
    if (aiProvider === 'other') {
      next.other = { ...next.other, ...models }
      if (patch.aiBaseUrl !== undefined) next.other.aiBaseUrl = validBaseUrl(patch.aiBaseUrl)
      if (!next.other.aiBaseUrl) throw new Error('Enter a web address for the AI service.')
      if (!next.other.aiModel) throw new Error('Enter a model name.')
      return
    }
    const { aiBaseUrl } = this.addressOf(aiProvider, access, {}, noAddress)
    if (patch.aiBaseUrl !== undefined && patch.aiBaseUrl !== aiBaseUrl) {
      throw new Error('The address of this service can not be changed.')
    }
    if (aiProvider === 'anthropic' && models.embedModel) throw new Error('Anthropic has no embedding models.')
    if (aiProvider === 'openai' && access === 'account' && models.embedModel) {
      throw new Error('ChatGPT accounts have no embedding models.')
    }
    if (aiProvider !== 'not-chosen') next.changedModels = { ...next.changedModels, ...models }
  }

  private addressOf(provider: AiChoice, access: AiAccess, changedModels: AiModels, other: AiAddress): AiAddress {
    if (provider === 'not-chosen') return noAddress
    if (provider === 'other') return other
    if (provider === 'private') {
      const { baseUrl: aiBaseUrl, model: aiModel, embedModel } = this.privateAi!
      return { aiBaseUrl, aiModel, embedModel, ...changedModels }
    }
    const preset = providerPresets[provider]
    const { model, embedModel } = (access === 'account' && preset.account) || preset
    const accountModel = provider === 'openai' && access === 'account' ? this.chatGptAccount()?.model : undefined
    return { aiBaseUrl: preset.baseUrl, aiModel: accountModel || model, embedModel, ...changedModels }
  }

  private accessFor(provider: AiChoice, chosenAccess: StoredSettings['chosenAccess']): AiAccess {
    if (!canSignIn(provider) || !this.hasSecret(accountName(provider))) return 'key'
    return chosenAccess[provider] === 'key' && this.hasKey(provider) ? 'key' : 'account'
  }

  private validAccess(wanted: AiAccess | undefined, provider: AiChoice, current: AiAccess, addsKey: boolean): AiAccess {
    if (wanted === undefined || wanted === current) return current
    if (wanted === 'key') {
      if (!addsKey && !this.hasKey(provider)) throw new Error('Add a key first.')
      return wanted
    }
    if (wanted !== 'account') throw new Error('This setting could not be saved.')
    if (!canSignIn(provider)) throw new Error(noSignIn(provider))
    if (!this.hasSecret(accountName(provider))) throw new Error('Sign in first.')
    return wanted
  }

  private accountName(provider: AiChoice): string {
    if (!canSignIn(provider) || !this.hasSecret(accountName(provider))) return ''
    if (provider === 'openrouter') return 'OpenRouter account'
    return this.chatGptAccount()?.email || 'ChatGPT account'
  }

  private accountCredential(provider: AiChoice): Credential {
    const chatGpt = provider === 'openai'
    if (this.openSecret(accountName(provider)) === '') return { key: '', chatGpt, error: lockedAccountError }
    if (chatGpt) {
      const account = this.chatGptAccount()
      return { key: '', chatGpt, error: account?.accessToken || account?.refreshToken ? '' : signInAgainError }
    }
    return { key: this.openJson<OpenRouterAccount>(accountName(provider))?.key ?? '', chatGpt, error: '' }
  }

  private hasKey(provider: AiChoice): boolean {
    if (provider === 'not-chosen') return false
    return provider === 'private' || keyFromEnvironment() !== '' || this.hasSecret(keyName(provider))
  }

  private validProvider(provider: AiChoice): AiChoice {
    if (provider === 'private' && !this.privateAi) throw new Error('There is no private setup on this computer.')
    const isKnown = ['not-chosen', 'other', 'private'].includes(provider) || Object.hasOwn(providerPresets, provider)
    if (!isKnown) throw new Error('This setting could not be saved.')
    return provider
  }

  private hasSecret(name: string): boolean {
    return this.db.prepare('SELECT 1 FROM settings WHERE name = ?').get(name) !== undefined
  }

  private openSecret(name: string): string | null {
    const known = this.openedSecrets.get(name)
    if (known !== undefined) return known
    const row = this.db.prepare('SELECT value FROM settings WHERE name = ?').get(name) as { value: Uint8Array } | undefined
    const secret = row ? this.unseal(row.value) : null
    this.openedSecrets.set(name, secret)
    return secret
  }

  private openJson<T>(name: string): T | null {
    const value = this.openSecret(name)
    return value ? (JSON.parse(value) as T) : null
  }

  private unseal(sealed: Uint8Array): string {
    try {
      return this.secrets.decrypt(sealed)
    } catch {
      return ''
    }
  }

  private stored(): StoredSettings {
    const row = this.db.prepare(`SELECT value FROM settings WHERE name = 'preferences'`).get() as { value: string } | undefined
    const saved = row ? (JSON.parse(row.value) as Partial<StoredSettings>) : {}
    const stored = { ...defaults, ...saved }
    if (saved.shortcutCopied === undefined && isTakenByAnother(stored)) stored.shortcutCopied = ''
    if (stored.aiProvider !== 'private' && stored.aiProvider !== 'not-chosen') return stored
    return { ...stored, aiProvider: this.privateAi ? 'private' : 'not-chosen' }
  }

  private write(name: string, value: string | Uint8Array): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)').run(name, value)
  }

  private savePreferences(preferences: StoredSettings): void {
    this.write('preferences', JSON.stringify(preferences))
  }

  private saveSecret(name: string, value: string): void {
    this.write(name, this.secrets.encrypt(value))
    this.openedSecrets.delete(name)
  }

  private forgetSecret(name: string): void {
    this.db.prepare('DELETE FROM settings WHERE name = ?').run(name)
    this.openedSecrets.delete(name)
  }
}

export function canSignIn(provider: AiChoice): provider is SignInProvider {
  return Object.hasOwn(providerPresets, provider) && providerPresets[provider as SignInProvider].account !== undefined
}

export function noSignIn(provider: AiChoice): string {
  return provider === 'anthropic'
    ? 'Anthropic does not allow signing in from other apps. Use a key.'
    : 'This service has no sign-in. Use a key.'
}

function keyFromEnvironment(): string {
  return process.env.CRUMBS_AI_KEY?.trim() ?? ''
}

function accountName(provider: AiChoice): string {
  return `account:${provider}`
}

function keyName(provider: AiChoice): string {
  return `aiKey:${provider}`
}

function originOf(address: string): string {
  return URL.parse(address)?.origin ?? ''
}

function isTakenByAnother({ shortcutCapture, shortcutSearch, shortcutCopied }: StoredSettings): boolean {
  const keysOf = (shortcut: string) => shortcut.toLowerCase().replace(/^(command|cmd|control|ctrl|cmdorctrl)\+/, 'commandorcontrol+')
  return [shortcutCapture, shortcutSearch].some((other) => keysOf(other) === keysOf(shortcutCopied))
}

function validPreferences(patch: SettingsPatch): Partial<Preferences> {
  const result: Partial<Preferences> = {}
  for (const name of ['aiEnabled', 'showButton', 'playsSound', 'openAtLogin', 'agentCapture', 'sendsToAntigravity', 'hasFinishedSetup', 'addsScreenshots', 'trashesScreenshots'] as const) {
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
  if (patch.agentAccess !== undefined) {
    if (!['off', 'read', 'read-and-save', 'organise'].includes(patch.agentAccess)) throw new Error('This setting could not be saved.')
    result.agentAccess = patch.agentAccess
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
  if (!value) return true
  const parts = value.split('+')
  const key = parts.pop() ?? ''
  const isFunctionKey = /^F\d+$/i.test(key)
  return keyPattern.test(key) && parts.every((part) => modifierPattern.test(part)) && (parts.length > 0 || isFunctionKey)
}

export function validBaseUrl(value: unknown): string {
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
