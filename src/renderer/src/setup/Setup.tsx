import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PermissionState } from '@shared/types'
import { providerPresets, type AiProvider, type SignInProvider } from '@shared/providers'
import { ArrowLeft01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { Switch } from '@/components/arc/switch/switch'
import { CrumbsMark } from '@/capture/mark'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { acceleratorToShortcut } from '@/app/shortcuts'
import { ACCOUNT_WORDS, KeyForm, SERVICES, ServiceList, ServiceLogo, serviceName, signsIn, useSignIn } from './ai'
import styles from './Setup.module.css'

type Step = 'welcome' | 'choose' | 'signin' | 'key' | 'signed' | 'permission' | 'try'
type Part = 'welcome' | 'choose' | 'connect' | 'permission' | 'try'

const PART_OF: Record<Step, Part> = { welcome: 'welcome', choose: 'choose', signin: 'connect', key: 'connect', signed: 'connect', permission: 'permission', try: 'try' }
const MOVE_ON_MS = 1600

function useAfter(ms: number, run: (() => void) | false) {
  const latest = useRef(run)
  latest.current = run
  const active = !!run
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => { if (latest.current) latest.current() }, ms)
    return () => clearTimeout(timer)
  }, [active, ms])
}

function usePermission(): PermissionState | null {
  const [state, setState] = useState<PermissionState | null>(null)
  useEffect(() => {
    const check = () => void window.crumbs.screenPermission().then(setState)
    check()
    const timer = setInterval(check, 1500)
    window.addEventListener('focus', check)
    return () => { clearInterval(timer); window.removeEventListener('focus', check) }
  }, [])
  return state
}

interface FrameProps { parts: Part[]; step: Step; onBack?(): void; children: ReactNode }

function Frame({ parts, step, onBack, children }: FrameProps) {
  return <section className={styles.frame} aria-label="Set up Crumbs">
    <header className={styles.top} data-drag>
      {onBack && <Button variant="ghost" size="sm" onClick={onBack}><Icon icon={ArrowLeft01Icon} />Back</Button>}
    </header>
    <div className={styles.column} key={step}>{children}</div>
    <div className={styles.progress} aria-hidden="true">{parts.map(part => <span key={part} data-on={part === PART_OF[step] || undefined} />)}</div>
  </section>
}

function SignIn({ provider, onDone, onUseKey }: { provider: SignInProvider; onDone(): void; onUseKey(): void }) {
  const signIn = useSignIn(provider, onDone)
  const words = ACCOUNT_WORDS[provider]
  if (signIn.waiting) return <>
    <h1>Finish in your browser</h1>
    <p>Crumbs carries on by itself once you are signed in.</p>
    <div className={styles.actions}>
      <Button variant="secondary" onClick={signIn.again}>Open the browser again</Button>
      <Button variant="ghost" onClick={signIn.cancel}>Cancel</Button>
    </div>
  </>
  return <>
    <h1>Use your {words.plan}</h1>
    <p>Crumbs sends what you save to {serviceName(provider)}, using your {words.plan}.</p>
    {signIn.problem && <p className={styles.problem} role="alert">{signIn.problem}</p>}
    <div className={styles.actions}><Button onClick={() => void signIn.start()}><ServiceLogo provider={provider} size={16} />{providerPresets[provider].account!.buttonLabel}</Button></div>
    <div className={styles.quiet}><Button variant="ghost" onClick={onUseKey}>Use an API key instead</Button></div>
  </>
}

export function Setup() {
  const { settings, saveSettings } = useAppData()
  const permission = usePermission()
  const [step, setStep] = useState<Step>('welcome')
  const [provider, setProvider] = useState<AiProvider | ''>('')
  const [chosen, setChosen] = useState<AiProvider | ''>('')
  const [problem, setProblem] = useState('')
  const [connected, setConnected] = useState(false)
  const [asksPermission, setAsksPermission] = useState(false)

  const ready = !!settings?.hasPrivateAi
  const blocked = permission === 'denied' || permission === 'unknown'
  if (blocked && !asksPermission) setAsksPermission(true)
  const parts: Part[] = ['welcome', ...(ready ? [] : ['choose', 'connect'] as Part[]), ...(asksPermission ? ['permission'] as Part[] : []), 'try']
  const afterAi = () => setStep(blocked ? 'permission' : 'try')
  const failed = (error: unknown) => setProblem(problemText(error))

  useAfter(MOVE_ON_MS, step === 'signed' && provider === 'openrouter' && afterAi)
  useAfter(MOVE_ON_MS, step === 'key' && connected && afterAi)
  useAfter(900, step === 'permission' && !blocked && permission !== null && (() => setStep('try')))

  useEffect(() => {
    if (step !== 'try') return
    let current = true
    const check = () => void window.crumbs.query({ limit: 1 }).then(found => { if (current && found.total > 0) void saveSettings({ hasFinishedSetup: true }) })
    check()
    const stop = window.crumbs.onLibraryChange(check)
    return () => { current = false; stop() }
  }, [step, saveSettings])

  if (!settings) return null
  const platform = window.crumbs.platform
  const mac = platform === 'darwin'

  if (step === 'welcome') return <Frame parts={parts} step={step}>
    <span className={styles.mark}><CrumbsMark size={48} /></span>
    <h1>Welcome to Crumbs</h1>
    <p>Save anything you see or hear, and find it again by describing it.</p>
    {ready && <p>Crumbs will use the AI already set up on this {mac ? 'Mac' : 'computer'}, so what you save is sent to that service.</p>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.actions}><Button onClick={() => {
      if (!ready) return setStep('choose')
      void saveSettings({ aiEnabled: true, aiProvider: 'private', aiAccess: 'key' }).then(() => { setProblem(''); afterAi() }, failed)
    }}>Continue</Button>
      {ready && <Button variant="ghost" onClick={() => void saveSettings({ aiEnabled: false }).then(() => { setProblem(''); afterAi() }, failed)}>Continue without AI</Button>}
    </div>
  </Frame>

  if (step === 'choose') return <Frame parts={parts} step={step} onBack={() => setStep('welcome')}>
    <h1>Choose your AI</h1>
    <p>Crumbs sends what you save to the service you choose, using your own account.</p>
    <ServiceList services={SERVICES} value={chosen} onChoose={setChosen} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.actions}>
      <Button disabled={!chosen} onClick={() => { setProblem(''); setConnected(false); setProvider(chosen); setStep(signsIn(chosen) ? 'signin' : 'key') }}>Continue</Button>
      <Button variant="ghost" onClick={() => void saveSettings({ aiEnabled: false }).then(() => { setProblem(''); afterAi() }, failed)}>Set up later</Button>
    </div>
  </Frame>

  if (step === 'signin' && signsIn(provider)) return <Frame parts={parts} step={step} onBack={() => setStep('choose')}>
    <SignIn key={provider} provider={provider} onDone={() => setStep('signed')} onUseKey={() => setStep('key')} />
  </Frame>

  if (step === 'signed' && signsIn(provider)) return <Frame parts={parts} step={step}>
    <span className={styles.badge}><ServiceLogo provider={provider} size={28} /></span>
    <h1>{provider === 'openai' ? 'You’re using your ChatGPT plan' : `Connected to ${serviceName(provider)}`}</h1>
    <p>Signed in as {settings.aiAccountName}.{provider === 'openai' && ' What Crumbs reads uses your ChatGPT plan, and you can manage usage in ChatGPT settings.'}</p>
    {provider === 'openai' && <div className={styles.actions}><Button onClick={afterAi}>Got it</Button></div>}
  </Frame>

  if (step === 'key' && provider && provider !== 'private') return <Frame parts={parts} step={step} onBack={() => setStep('choose')}>
    <h1>{provider === 'other' ? 'Connect your AI' : <span className={styles.titled}><ServiceLogo provider={provider} size={28} />Paste your {serviceName(provider)} key</span>}</h1>
    <KeyForm key={provider} provider={provider} onConnected={() => setConnected(true)} />
    {signsIn(provider) && <div className={styles.quiet}><Button variant="ghost" onClick={() => setStep('signin')}>Sign in instead</Button></div>}
  </Frame>

  if (step === 'permission') return <Frame parts={parts} step={step} onBack={() => setStep(ready ? 'welcome' : 'choose')}>
    <h1>Allow screen recording</h1>
    <p>In System Settings, turn on Crumbs under Screen & System Audio Recording. Crumbs carries on by itself once it is on.</p>
    <div className={styles.system} aria-hidden="true" inert>
      <span className={styles.appIcon}><CrumbsMark size={18} /></span>Crumbs<Switch checked={!blocked} tabIndex={-1} />
    </div>
    <div className={styles.actions}><Button onClick={() => void window.crumbs.openScreenPermissionSettings()}>Open System Settings</Button></div>
  </Frame>

  return <Frame parts={parts} step="try" onBack={() => setStep(asksPermission ? 'permission' : ready ? 'welcome' : 'choose')}>
    <h1>Save your first thing</h1>
    <p className={styles.keys}>Press <Kbd keys={acceleratorToShortcut(settings.shortcutCapture, platform)} platform={mac ? 'mac' : 'pc'} />{settings.showButton && ' or the floating button'}, anywhere on your {mac ? 'Mac' : 'computer'}.</p>
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.quiet}><Button variant="ghost" onClick={() => void saveSettings({ hasFinishedSetup: true }).catch(failed)}>Skip</Button></div>
  </Frame>
}
