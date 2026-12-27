import { useEffect, useRef, useState } from 'react'
import type { Settings } from '@shared/types'
import { providerPresets, type AccountAccess, type AiProvider, type SignInProvider } from '@shared/providers'
import { ActionButton } from '@/components/arc/action-button/action-button'
import { Button } from '@/components/arc/button/button'
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog'
import { Input } from '@/components/arc/input/input'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { Select } from '@/components/arc/select/select'
import { ShortcutRecorder } from '@/components/arc/shortcut-recorder/shortcut-recorder'
import { Switch } from '@/components/arc/switch/switch'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { navigate } from '@/app/route'
import { acceleratorToShortcut, shortcutToAccelerator } from '@/app/shortcuts'
import { useScreenPermission } from '@/library/FirstRun'
import { ProviderLogo, type ProviderMark } from '@/ui/brand'
import styles from './SettingsDialog.module.css'

const THEMES = [{ value: 'system', label: 'Match system' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]
const SHORTCUTS = [
  { key: 'shortcutCapture', label: 'Capture the screen', fallback: 'Alt+Shift+S' },
  { key: 'shortcutArea', label: 'Capture an area', fallback: 'Alt+Shift+A' },
  { key: 'shortcutSearch', label: 'Search Crumbs', fallback: 'Alt+Shift+F' }
] as const

function serviceName({ aiProvider, aiBaseUrl }: Settings) {
  if (aiProvider in providerPresets) return providerPresets[aiProvider as keyof typeof providerPresets].name
  try { return new URL(aiBaseUrl).host } catch { return 'the service you choose' }
}

function OtherService({ onSave }: { onSave(patch: { aiProvider: 'other'; aiBaseUrl: string; aiModel: string }): Promise<unknown> }) {
  const [address, setAddress] = useState('')
  const [model, setModel] = useState('')
  const [problem, setProblem] = useState('')
  return <form className={styles.group} onSubmit={event => {
    event.preventDefault()
    void onSave({ aiProvider: 'other', aiBaseUrl: address.trim(), aiModel: model.trim() }).catch(error => setProblem(problemText(error)))
  }}>
    <Input label="Server address" value={address} spellCheck={false} autoComplete="off" className={styles.field} placeholder="http://localhost:11434/v1" onChange={event => setAddress(event.target.value)} />
    <Input label="Model" value={model} spellCheck={false} autoComplete="off" className={styles.field} onChange={event => setModel(event.target.value)} error={problem || undefined} />
    <div><Button type="submit" disabled={!address.trim() || !model.trim()}>Use this service</Button></div>
  </form>
}

const PLAN_SEEN = 'crumbs.chatgptPlanSeen'
const SERVICE_ORDER: ProviderMark[] = ['openai', 'openrouter', 'anthropic']

interface AccountProps {
  provider: SignInProvider
  account: AccountAccess
  name: string
  onChanged(): Promise<unknown>
  onUseKey(): void
}

function Account({ provider, account, name, onChanged, onUseKey }: AccountProps) {
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState('')
  const [limit, setLimit] = useState(false)
  const [planNote, setPlanNote] = useState(false)
  const attempt = useRef(0)
  const chatgpt = provider === 'openai'

  useEffect(() => () => { if (attempt.current) void window.crumbs.cancelAiSignIn() }, [])

  useEffect(() => {
    if (!name) return setLimit(false)
    let current = true
    void window.crumbs.checkAiConnection().then(result => {
      if (!current) return
      const reached = !result.ok && /limit/i.test(result.error ?? '')
      setLimit(reached)
      setProblem(result.ok || reached ? '' : result.error ?? '')
    })
    return () => { current = false }
  }, [name])

  async function signIn() {
    const mine = ++attempt.current
    setWaiting(true)
    setProblem('')
    try {
      await window.crumbs.signInToAi(provider)
      if (mine !== attempt.current) return
      await onChanged()
      if (chatgpt && !localStorage.getItem(PLAN_SEEN)) setPlanNote(true)
    } catch (error) {
      if (mine === attempt.current) setProblem(problemText(error))
    } finally {
      if (mine === attempt.current) { attempt.current = 0; setWaiting(false) }
    }
  }

  function cancel() {
    attempt.current = 0
    setWaiting(false)
    void window.crumbs.cancelAiSignIn()
  }

  const manageUsage = () => void window.crumbs.openUrl(account.usagePage)

  if (waiting) return <>
    <p>Finish signing in in your browser.</p>
    <div className={styles.actions}>
      <Button variant="secondary" size="sm" onClick={() => { attempt.current++; void window.crumbs.cancelAiSignIn().then(signIn, signIn) }}>Open the browser again</Button>
      <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
    </div>
  </>

  if (!name) return <>
    <div><Button onClick={() => void signIn()}><ProviderLogo provider={provider} />{account.buttonLabel}</Button></div>
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.quiet}><Button variant="ghost" size="sm" onClick={onUseKey}>Use an API key instead</Button></div>
  </>

  return <>
    {planNote && <div className={styles.note}>
      <p className={styles.strong}><ProviderLogo provider="openai" />You’re using your ChatGPT plan</p>
      <p>What Crumbs reads uses your ChatGPT plan. You can manage usage in ChatGPT settings.</p>
      <Button variant="secondary" size="sm" onClick={() => { localStorage.setItem(PLAN_SEEN, '1'); setPlanNote(false) }}>Got it</Button>
    </div>}
    {limit && <div className={styles.problem} role="alert">
      <p className={styles.strong}><ProviderLogo provider={provider} />Usage limit reached</p>
      <p>Crumbs cannot read new saves until there is room again. Review your plan or the limit for Crumbs in {chatgpt ? 'ChatGPT settings' : 'your account'}.</p>
      <Button size="sm" onClick={manageUsage}>Manage usage</Button>
    </div>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.account}>
      <span><span className={styles.strong}>{name}</span><span className={styles.plain}>{chatgpt ? 'Using ChatGPT plan' : `Using your ${providerPresets[provider].name} account`}</span></span>
      {!limit && <Button variant="ghost" size="sm" onClick={manageUsage}>Manage usage</Button>}
    </div>
    <div className={styles.quiet}>
      <Button variant="ghost" size="sm" onClick={() => void window.crumbs.signOutOfAi(provider).then(onChanged).catch(error => setProblem(problemText(error)))}>Sign out</Button>
      <Button variant="ghost" size="sm" onClick={onUseKey}>Use an API key instead</Button>
    </div>
  </>
}

function TextSetting({ label, value, onSave, placeholder }: { label: string; value: string; onSave(next: string): void; placeholder?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return <Input label={label} value={draft} placeholder={placeholder} spellCheck={false} autoComplete="off" className={styles.field}
    onChange={event => setDraft(event.target.value)} onBlur={() => { if (draft.trim() !== value) onSave(draft.trim()) }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}

function SettingsBody({ settings }: { settings: Settings }) {
  const { saveSettings } = useAppData()
  const [permission, openPermission] = useScreenPermission()
  const [key, setKey] = useState('')
  const [problem, setProblem] = useState('')
  const [addingOther, setAddingOther] = useState(false)
  const platform = window.crumbs.platform
  const arcPlatform = platform === 'darwin' ? 'mac' : 'other'
  const save = (patch: Parameters<typeof saveSettings>[0]) => void saveSettings(patch).then(() => setProblem(''), error => setProblem(problemText(error)))

  async function check() {
    setProblem('')
    if (key.trim()) { await saveSettings({ aiKey: key.trim() }); setKey('') }
    const result = await window.crumbs.checkAiConnection()
    if (!result.ok) throw new Error(result.error || 'The AI server did not answer. Check the key and the server address.')
  }

  const chosen = settings.aiProvider !== 'not-chosen' && !addingOther
  const preset = settings.aiProvider in providerPresets ? providerPresets[settings.aiProvider as keyof typeof providerPresets] : undefined
  const account = settings.aiAccess === 'account' && (settings.aiProvider === 'openai' || settings.aiProvider === 'openrouter') ? providerPresets[settings.aiProvider].account : undefined
  const services = [
    ...SERVICE_ORDER.map(value => ({ value, label: providerPresets[value].name, icon: <ProviderLogo provider={value} /> })),
    { value: 'other', label: 'Other' },
    ...(settings.hasPrivateAi ? [{ value: 'private', label: 'This computer’s setup' }] : [])
  ]

  function choose(aiProvider: string) {
    setKey('')
    setProblem('')
    setAddingOther(false)
    const signIn = aiProvider in providerPresets && !!providerPresets[aiProvider as ProviderMark].account
    if (aiProvider !== 'other') return save({ aiProvider: aiProvider as AiProvider, aiAccess: signIn ? 'account' : 'key' })
    void saveSettings({ aiProvider: 'other', aiAccess: 'key' }).catch(() => setAddingOther(true))
  }

  return <div className={styles.body}>
    {permission === 'denied' && <div className={styles.problem} role="alert">
      <p>Crumbs is not allowed to record the screen, so captures will be empty. Turn it on in System Settings.</p>
      <Button variant="secondary" size="sm" onClick={openPermission}>Open System Settings</Button>
    </div>}

    <section className={styles.group}>
      <div className={styles.row}><span id="setting-theme">Theme</span>
        <SegmentedControl label="Theme" options={THEMES} value={settings.theme} onValueChange={theme => save({ theme: theme as Settings['theme'] })} />
      </div>
      <Switch label="Show the floating button" checked={settings.showButton} onCheckedChange={showButton => save({ showButton })} />
      <Switch label="Open Crumbs at login" checked={settings.openAtLogin} onCheckedChange={openAtLogin => save({ openAtLogin })} />
    </section>

    <section className={styles.group}>
      <h3>Shortcuts</h3>
      {SHORTCUTS.map(shortcut => <ShortcutRecorder key={shortcut.key} label={shortcut.label} platform={arcPlatform} warnReserved
        value={settings[shortcut.key] ? acceleratorToShortcut(settings[shortcut.key], platform) : null}
        resetValue={acceleratorToShortcut(shortcut.fallback, platform)}
        bindings={SHORTCUTS.filter(other => other.key !== shortcut.key && settings[other.key]).map(other => ({ label: other.label, shortcut: acceleratorToShortcut(settings[other.key], platform) }))}
        onValueChange={(value, details) => {
          const taken = SHORTCUTS.find(other => other.label === details.replaced?.label)
          save({ [shortcut.key]: value ? shortcutToAccelerator(value, platform) : '', ...(taken ? { [taken.key]: '' } : {}) })
        }} />)}
    </section>

    <section className={styles.group}>
      <h3>AI</h3>
      <Switch label="Write titles, tags and summaries" checked={settings.aiEnabled} onCheckedChange={aiEnabled => save({ aiEnabled })} />
      {settings.aiEnabled && <>
        <Select label="Service" placeholder="Choose a service" options={services} value={addingOther ? 'other' : chosen ? settings.aiProvider : ''} onValueChange={choose} />
        {addingOther && <OtherService onSave={async patch => { await saveSettings(patch); setAddingOther(false) }} />}
        {chosen && <>
          <p className={styles.plain}>Everything in your library is sent to {serviceName(settings)}.</p>
          {account && <Account key={settings.aiProvider} provider={settings.aiProvider as SignInProvider} account={account} name={settings.aiAccountName}
            onChanged={() => saveSettings({})} onUseKey={() => save({ aiAccess: 'key' })} />}
          {!account && <>
          {settings.aiProvider !== 'private' && <Input label="Key" type="password" value={key} autoComplete="off" spellCheck={false} className={styles.field}
            placeholder={settings.hasKey ? 'A key is saved. Paste a new one to replace it' : 'Paste your key'} onChange={event => setKey(event.target.value)} />}
          {problem && <p className={styles.problem} role="alert">{problem}</p>}
          <div className={styles.actions}>
            <ActionButton label="Check connection" pendingLabel="Checking" successLabel="Connected" onAction={check} onActionError={error => setProblem(problemText(error))} />
            {preset && !settings.hasKey && <Button variant="ghost" onClick={() => void window.crumbs.openUrl(preset.keyPage)}>Get a key</Button>}
          </div>
          {preset?.account && <div className={styles.quiet}><Button variant="ghost" size="sm" onClick={() => save({ aiAccess: 'account' })}>Sign in instead</Button></div>}
          {settings.aiProvider !== 'private' && <details className={styles.advanced}>
            <summary>Advanced</summary>
            <div className={styles.group}>
              {settings.aiProvider === 'other' && <TextSetting label="Server address" value={settings.aiBaseUrl} onSave={aiBaseUrl => save({ aiBaseUrl })} />}
              <TextSetting label="Model for reading" value={settings.aiModel} onSave={aiModel => save({ aiModel })} />
              <TextSetting label="Model for search" value={settings.embedModel} onSave={embedModel => save({ embedModel })} />
            </div>
          </details>}
          </>}
        </>}
      </>}
    </section>
  </div>
}

export function SettingsDialog({ open }: { open: boolean }) {
  const { settings } = useAppData()
  return <Dialog open={open} onOpenChange={next => navigate({ settings: next }, 'replace')}>
    <DialogContent title="Settings" className={styles.dialog} aria-describedby={undefined}>
      {settings ? <SettingsBody settings={settings} /> : null}
    </DialogContent>
  </Dialog>
}
