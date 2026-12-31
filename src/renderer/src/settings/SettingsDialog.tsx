import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LocalSearchStatus, ModelsFound, Settings, SettingsPatch, ShortcutName } from '@shared/types'
import { providerPresets, type AiProvider, type SignInProvider } from '@shared/providers'
import { LinkSquare02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog'
import { Input } from '@/components/arc/input/input'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { ShortcutRecorder } from '@/components/arc/shortcut-recorder/shortcut-recorder'
import { Switch } from '@/components/arc/switch/switch'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { navigate } from '@/app/route'
import { saveUnfinished } from '@/app/unsaved'
import { acceleratorToShortcut, shortcutToAccelerator } from '@/app/shortcuts'
import { useScreenPermission } from '@/library/FirstRun'
import { ModelPicker } from '@/setup/ModelPicker'
import { ACCOUNT_WORDS, KeyForm, SERVICES, ServiceList, ServiceLogo, serviceName, signsIn, useSignIn } from '@/setup/ai'
import { sizeText } from '@/ui/format'
import { AgentActivity } from './AgentActivity'
import { AgentDetails, BrowserExtension, SendToAntigravity } from './Connections'
import { Screenshots } from './Screenshots'
import { Updates } from './Updates'
import styles from './SettingsDialog.module.css'

const THEMES = [{ value: 'system', label: 'Match system' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]
const AGENT_ACCESS = [{ value: 'off', label: 'Off' }, { value: 'read', label: 'Read' }, { value: 'read-and-save', label: 'Save' }, { value: 'organise', label: 'Organise' }]
const AGENTS_MAY: Record<Settings['agentAccess'], string> = {
  off: 'Let Claude, Codex, Antigravity and other agents use Crumbs, also while its window is closed.',
  read: 'Agents can search and look at what you saved. They never see private saves.',
  'read-and-save': 'Agents can also save new things. They never see private saves.',
  organise: 'Agents can also change titles, notes, tags and groups, and move things to the bin. They never see private saves, and cannot empty the bin.'
}
const SHORTCUTS = [
  { key: 'shortcutCapture', label: 'Capture', fallback: 'CommandOrControl+Shift+1' },
  { key: 'shortcutSearch', label: 'Search Crumbs', fallback: 'Alt+Shift+F' },
  { key: 'shortcutCopied', label: 'Save what you copied', fallback: 'CommandOrControl+Shift+2' }
] as const
const PLAN_SEEN = 'crumbs.chatgptPlanSeen'

function Account({ provider, name, onUseKey }: { provider: SignInProvider; name: string; onUseKey(): void }) {
  const { saveSettings } = useAppData()
  const [limit, setLimit] = useState(false)
  const [problem, setProblem] = useState('')
  const [planNote, setPlanNote] = useState(false)
  const words = ACCOUNT_WORDS[provider]
  const signIn = useSignIn(provider, () => { if (provider === 'openai' && !localStorage.getItem(PLAN_SEEN)) setPlanNote(true) })
  const manageUsage = () => void window.crumbs.openUrl(providerPresets[provider].account!.usagePage)

  useEffect(() => {
    if (!name) return setLimit(false)
    let current = true
    void window.crumbs.checkAiConnection().then(result => {
      if (!current) return
      const reached = !result.ok && /limit/i.test(result.error ?? '')
      setLimit(reached)
      setProblem(result.ok || reached ? '' : result.error || `Crumbs could not reach ${serviceName(provider)}. Check your connection, or sign out and sign in again.`)
    })
    return () => { current = false }
  }, [name, provider])

  if (signIn.waiting) return <>
    <p>Finish in your browser.</p>
    <div className={styles.actions}>
      <Button variant="secondary" size="sm" onClick={signIn.again}>Open the browser again</Button>
      <Button variant="ghost" size="sm" onClick={signIn.cancel}>Cancel</Button>
    </div>
  </>

  if (!name) return <>
    {signIn.problem && <p className={styles.problem} role="alert">{signIn.problem}</p>}
    <div><Button onClick={() => void signIn.start()}><ServiceLogo provider={provider} size={16} />{providerPresets[provider].account!.buttonLabel}</Button></div>
    <div className={styles.quiet}><Button variant="ghost" size="sm" onClick={onUseKey}>Use an API key instead</Button></div>
  </>

  return <>
    {planNote && <div className={styles.note}>
      <p className={styles.strong}><ServiceLogo provider="openai" size={16} />You’re using your ChatGPT plan</p>
      <p>What Crumbs reads uses your ChatGPT plan. You can manage usage in ChatGPT settings.</p>
      <Button variant="secondary" size="sm" onClick={() => { localStorage.setItem(PLAN_SEEN, '1'); setPlanNote(false) }}>Got it</Button>
    </div>}
    {limit && <div className={styles.problem} role="alert">
      <p className={styles.strong}><ServiceLogo provider={provider} size={16} />Usage limit reached</p>
      <p>Crumbs cannot read new saves until there is room again. Review your plan or the limit for Crumbs in {words.usage}.</p>
      <Button size="sm" onClick={manageUsage}>Manage usage<Icon icon={LinkSquare02Icon} /></Button>
    </div>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.account}>
      <span><span className={styles.strong}>{name}</span><span className={styles.plain}>Using {words.plan}</span></span>
      {!limit && <Tooltip content={`Opens ${words.usage}`}><Button variant="ghost" size="sm" onClick={manageUsage}>Manage usage<Icon icon={LinkSquare02Icon} /></Button></Tooltip>}
    </div>
    <div className={styles.quiet}>
      <Button variant="ghost" size="sm" onClick={() => void window.crumbs.signOutOfAi(provider).then(() => saveSettings({})).catch(error => setProblem(problemText(error)))}>Sign out</Button>
      <Button variant="ghost" size="sm" onClick={onUseKey}>Use an API key instead</Button>
    </div>
  </>
}

function TextSetting({ label, value, onSave }: { label: string; value: string; onSave(next: string): void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return <Input label={label} value={draft} spellCheck={false} autoComplete="off" className={styles.field}
    onChange={event => setDraft(event.target.value)} onBlur={() => { if (draft.trim() !== value) onSave(draft.trim()) }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}

function Models({ settings, asksForSearch, save }: { settings: Settings; asksForSearch: boolean; save(patch: SettingsPatch): void }) {
  const { aiModel, embedModel, aiBaseUrl, hasKey } = settings
  const [found, setFound] = useState<ModelsFound | null>(null)

  useEffect(() => {
    let current = true
    setFound(null)
    void window.crumbs.findModels().then(models => { if (current) setFound(models) }, () => undefined)
    return () => { current = false }
  }, [aiBaseUrl, hasKey])

  return <>
    {found?.models.length
      ? <ModelPicker label="Model for reading" models={found.models} value={aiModel} onChoose={next => save({ aiModel: next })} />
      : <TextSetting label="Model for reading" value={aiModel} onSave={next => save({ aiModel: next })} />}
    {asksForSearch && (found?.searchModels.length
      ? <ModelPicker label="Model for search" models={found.searchModels} value={embedModel} none="None" onChoose={next => save({ embedModel: next })} />
      : <TextSetting label="Model for search" value={embedModel} onSave={next => save({ embedModel: next })} />)}
  </>
}

function Ai({ settings, save }: { settings: Settings; save(patch: SettingsPatch): void }) {
  const inUse = settings.aiProvider === 'not-chosen' ? '' : settings.aiProvider
  const [chosen, setChosen] = useState<AiProvider | ''>(inUse)
  const [byKey, setByKey] = useState(settings.aiAccess === 'key')
  const [replacing, setReplacing] = useState(false)
  const [isAdvanced, setIsAdvanced] = useState(false)
  const services: AiProvider[] = settings.hasPrivateAi ? [...SERVICES, 'private'] : SERVICES
  const current = chosen === inUse
  const connected = current && (chosen === 'private' || (settings.aiAccess === 'account' ? !!settings.aiAccountName : settings.hasKey))
  const showsAccount = signsIn(chosen) && !byKey
  const showsKey = !!chosen && chosen !== 'private' && !showsAccount

  function choose(provider: AiProvider) {
    setChosen(provider)
    setReplacing(false)
    setByKey(provider === inUse ? settings.aiAccess === 'key' : !signsIn(provider))
    if (provider === 'private') save({ aiProvider: 'private', aiAccess: 'key' })
  }

  return <>
    <p className={styles.plain}>{!chosen ? 'Choose where what you save is sent.'
      : current && connected ? `While this is on, what you save is sent to ${chosen === 'other' ? 'your server' : chosen === 'private' ? 'the AI set up on this computer' : serviceName(chosen)}.`
        : inUse && !current ? `What you save is still sent to ${serviceName(inUse)} until ${chosen === 'other' ? 'your server' : serviceName(chosen)} is connected.`
          : `Nothing is sent until ${chosen === 'other' ? 'your server' : serviceName(chosen)} is connected.`}</p>
    <ServiceList services={services} value={chosen} compact onChoose={choose} />
    {showsAccount && <Account key={chosen} provider={chosen} name={current && settings.aiAccess === 'account' ? settings.aiAccountName : ''} onUseKey={() => setByKey(true)} />}
    {showsKey && (connected && !replacing
      ? <div className={styles.account}>
        <span><span className={styles.strong}>Connected with a key</span></span>
        <Button variant="ghost" size="sm" onClick={() => setReplacing(true)}>Change key</Button>
      </div>
      : <KeyForm key={chosen} provider={chosen} size="sm" onConnected={() => setReplacing(false)} />)}
    {showsKey && signsIn(chosen) && <div className={styles.quiet}><Button variant="ghost" size="sm" onClick={() => { setByKey(false); setReplacing(false) }}>Sign in instead</Button></div>}
    {showsKey && connected && <details className={styles.advanced} onToggle={event => setIsAdvanced(event.currentTarget.open)}>
      <summary>Advanced</summary>
      <div className={styles.group}>
        {chosen === 'other' && <TextSetting label="Address" value={settings.aiBaseUrl} onSave={aiBaseUrl => save({ aiBaseUrl })} />}
        {isAdvanced && <Models settings={settings} asksForSearch={chosen === 'other' || chosen === 'openai' || chosen === 'openrouter'} save={save} />}
      </div>
    </details>}
  </>
}

const STATUS_EVERY_MS = 500
const itemCount = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`

function isAdding({ state, receivedBytes, downloadBytes }: LocalSearchStatus) {
  return state === 'on' && receivedBytes < downloadBytes
}

function LocalSearch() {
  const [status, setStatus] = useState<LocalSearchStatus | null>(null)
  const [problem, setProblem] = useState('')
  const isBusy = status?.state === 'downloading' || !!status && isAdding(status) || !!status?.itemsLeft && !status.waitsForPower

  useEffect(() => {
    const load = () => void window.crumbs.localSearchStatus().then(setStatus)
    load()
    if (!isBusy) return window.crumbs.onLibraryChange(load)
    const timer = setInterval(load, STATUS_EVERY_MS)
    return () => clearInterval(timer)
  }, [isBusy])

  function turn(isOn: boolean) {
    setProblem('')
    void (isOn ? window.crumbs.turnOnLocalSearch() : window.crumbs.turnOffLocalSearch())
      .then(() => window.crumbs.localSearchStatus()).then(setStatus, error => setProblem(problemText(error)))
  }

  if (!status) return null
  const failure = problem || status.error
  const size = sizeText(status.downloadBytes)
  return <>
    <Switch label="Find by meaning on this computer" checked={status.state !== 'off'} onCheckedChange={turn} />
    {failure
      ? <div className={styles.problem} role="alert"><p>{failure}</p><Button variant="secondary" size="sm" onClick={() => turn(true)}>Try again</Button></div>
      : <p className={styles.plain}>{status.state === 'downloading' || isAdding(status) ? `${sizeText(status.receivedBytes)} of ${size} downloaded`
        : status.state === 'off' ? `Downloads ${size}`
          : status.itemsLeft ? `${itemCount(status.itemsLeft)} left to read${status.waitsForPower ? ', once this computer is plugged in' : ''}`
            : status.itemsFailed ? `${itemCount(status.itemsFailed)} could not be read` : `${size} on this computer`}</p>}
  </>
}

function Storage() {
  const [storage, setStorage] = useState<{ bytes: number; dir: string } | null>(null)
  useEffect(() => { void window.crumbs.storage().then(setStorage) }, [])
  return <section className={styles.group}>
    <h3>Storage</h3>
    <div className={styles.row}><span>Used on this computer</span><span className={styles.value}>{storage ? sizeText(storage.bytes) : ''}</span></div>
    <p className={styles.path}>{storage?.dir}</p>
  </section>
}

function SettingsBody({ settings }: { settings: Settings }) {
  const { saveSettings } = useAppData()
  const [permission, openPermission] = useScreenPermission()
  const [problem, setProblem] = useState('')
  const platform = window.crumbs.platform
  const [held, setHeld] = useState<ShortcutName[]>([])
  useEffect(() => {
    void window.crumbs.shortcutProblems().then(setHeld)
    return window.crumbs.onShortcutProblemsChange(setHeld)
  }, [settings.shortcutCapture, settings.shortcutSearch, settings.shortcutCopied])
  const save = (patch: SettingsPatch) => void saveSettings(patch).then(() => setProblem(''), error => setProblem(problemText(error)))

  return <div className={styles.body}>
    {permission === 'denied' && <div className={styles.problem} role="alert">
      <p>Crumbs is not allowed to record the screen, so captures will be empty. Turn it on in System Settings.</p>
      <Button variant="secondary" size="sm" onClick={openPermission}>Open System Settings</Button>
    </div>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}

    <section className={styles.group}>
      <div className={styles.row}><span>Theme</span>
        <SegmentedControl label="Theme" options={THEMES} value={settings.theme} onValueChange={theme => save({ theme: theme as Settings['theme'] })} />
      </div>
      <Switch label="Show the floating button" checked={settings.showButton} onCheckedChange={showButton => save({ showButton })} />
      <Switch label="Play a sound when you capture" checked={settings.playsSound} onCheckedChange={playsSound => save({ playsSound })} />
      <Switch label="Open Crumbs at login" checked={settings.openAtLogin} onCheckedChange={openAtLogin => save({ openAtLogin })} />
      <BrowserExtension />
    </section>

    <Screenshots settings={settings} save={save} />

    <section className={styles.group}>
      <h3>Shortcuts</h3>
      {SHORTCUTS.map(shortcut => <Fragment key={shortcut.key}><ShortcutRecorder label={shortcut.label} platform={platform === 'darwin' ? 'mac' : 'other'} warnReserved
        onRecordingChange={recording => void window.crumbs.setRecordingShortcut(recording)}
        value={settings[shortcut.key] ? acceleratorToShortcut(settings[shortcut.key], platform) : null}
        resetValue={acceleratorToShortcut(shortcut.fallback, platform)}
        bindings={SHORTCUTS.filter(other => other.key !== shortcut.key && settings[other.key]).map(other => ({ label: other.label, shortcut: acceleratorToShortcut(settings[other.key], platform) }))}
        onValueChange={(value, details) => {
          const taken = SHORTCUTS.find(other => other.label === details.replaced?.label)
          save({ [shortcut.key]: value ? shortcutToAccelerator(value, platform) : '', ...(taken ? { [taken.key]: '' } : {}) })
        }} />
        {held.includes(shortcut.key) && settings[shortcut.key] && <p className={styles.problem} role="alert">Another app is using these keys, so they do nothing in Crumbs. Record different keys here, or free them in that app.</p>}
      </Fragment>)}
    </section>

    <section className={styles.group}>
      <h3>Search</h3>
      <LocalSearch />
    </section>

    <section className={styles.group} data-section="ai">
      <h3>AI</h3>
      <Switch label="Write titles, tags and summaries" checked={settings.aiEnabled} onCheckedChange={aiEnabled => save({ aiEnabled })} />
      {settings.aiEnabled
        ? <Ai key={`${settings.aiProvider}:${settings.aiAccess}`} settings={settings} save={save} />
        : <p className={styles.plain}>While this is off, nothing you save is sent anywhere.</p>}
    </section>

    <section className={styles.group}>
      <h3>Agents</h3>
      <div className={styles.row}><span>Access to your library</span>
        <SegmentedControl label="Agent access" options={AGENT_ACCESS} value={settings.agentAccess} onValueChange={agentAccess => save({ agentAccess: agentAccess as Settings['agentAccess'] })} />
      </div>
      <p className={styles.plain}>{AGENTS_MAY[settings.agentAccess]}</p>
      {(settings.agentAccess === 'read-and-save' || settings.agentAccess === 'organise') && <Switch label="Let agents take screenshots" checked={settings.agentCapture} onCheckedChange={agentCapture => save({ agentCapture })} />}
      {settings.agentAccess !== 'off' && <AgentDetails />}
      <SendToAntigravity isOn={settings.sendsToAntigravity} onTurn={sendsToAntigravity => save({ sendsToAntigravity })} />
      <AgentActivity />
    </section>

    <Storage />

    <section className={styles.group}>
      <div className={styles.row}><span>How Crumbs works</span>
        <Button variant="secondary" size="sm" onClick={() => void saveUnfinished().then(isSaved => { if (isSaved) navigate({ settings: false, tutorial: true }, 'replace') })}>Show tutorial</Button>
      </div>
    </section>

    <Updates />
  </div>
}

export function SettingsDialog({ open }: { open: boolean }) {
  const { settings } = useAppData()
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (open) body.current?.closest('[role="dialog"]')?.scrollTo({ top: 0 }) }, [open])
  return <Dialog open={open} onOpenChange={next => navigate({ settings: next }, 'replace')}>
    <DialogContent title="Settings" className={styles.dialog} aria-describedby={undefined}>
      <div ref={body}>{settings ? <SettingsBody settings={settings} /> : null}</div>
    </DialogContent>
  </Dialog>
}
