import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ModelsFound } from '@shared/types'
import { providerPresets, type AiProvider, type SignInProvider } from '@shared/providers'
import { ComputerIcon, LinkSquare02Icon, ServerStack01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { ProviderLogo } from '@/ui/brand'
import { ModelPicker } from './ModelPicker'
import styles from './ai.module.css'

export const SERVICES: AiProvider[] = ['openai', 'openrouter', 'anthropic', 'other']

export const ACCOUNT_WORDS: Record<SignInProvider, { plan: string; usage: string }> = {
  openai: { plan: 'ChatGPT plan', usage: 'ChatGPT settings' },
  openrouter: { plan: 'OpenRouter credits', usage: 'your OpenRouter account' }
}

export function serviceName(provider: AiProvider): string {
  return provider === 'other' ? 'Other' : provider === 'private' ? 'This computer’s setup' : providerPresets[provider].name
}

export function signsIn(provider: AiProvider | ''): provider is SignInProvider {
  return provider === 'openai' || provider === 'openrouter'
}

export function ServiceLogo({ provider, size = 20 }: { provider: AiProvider; size?: number }) {
  if (provider === 'other' || provider === 'private') return <Icon icon={provider === 'other' ? ServerStack01Icon : ComputerIcon} size={size < 20 ? 16 : 20} />
  return <ProviderLogo provider={provider} size={size} />
}

interface ServiceListProps {
  services: AiProvider[]
  value: AiProvider | ''
  compact?: boolean
  onChoose(provider: AiProvider): void
}

export function ServiceList({ services, value, compact, onChoose }: ServiceListProps) {
  return <div className={styles.services} role="radiogroup" aria-label="AI service" data-compact={compact || undefined}
    onKeyDown={event => {
      if (!event.key.startsWith('Arrow')) return
      event.preventDefault()
      const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      rows[(at + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : rows.length - 1)) % rows.length]?.focus()
    }}>
    {services.map(provider => {
      const chosen = provider === value
      return <button key={provider} type="button" role="radio" aria-checked={chosen} className={styles.service} data-chosen={chosen || undefined} onClick={() => onChoose(provider)}>
        <ServiceLogo provider={provider} size={compact ? 16 : 20} />
        <span className={styles.serviceName}>{serviceName(provider)}</span>
        <span className={styles.check}>{chosen && <Icon icon={Tick02Icon} />}</span>
      </button>
    })}
  </div>
}

export function useSignIn(provider: SignInProvider, onDone: () => void) {
  const { saveSettings } = useAppData()
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState('')
  const attempt = useRef(0)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => () => { if (attempt.current) void window.crumbs.cancelAiSignIn() }, [])

  async function start() {
    const mine = ++attempt.current
    setWaiting(true)
    setProblem('')
    try {
      await window.crumbs.signInToAi(provider)
      if (mine !== attempt.current) return
      await saveSettings({})
      attempt.current = 0
      setWaiting(false)
      done.current()
    } catch (error) {
      if (mine !== attempt.current) return
      attempt.current = 0
      setWaiting(false)
      setProblem(problemText(error))
    }
  }

  return {
    waiting, problem, start,
    again() { attempt.current++; void window.crumbs.cancelAiSignIn().then(start, start) },
    cancel() { attempt.current = 0; setWaiting(false); void window.crumbs.cancelAiSignIn() }
  }
}

export function GetKey({ provider, size }: { provider: Exclude<AiProvider, 'other' | 'private'>; size?: 'sm' }) {
  const page = providerPresets[provider].keyPage
  return <Tooltip content={`Opens ${new URL(page).host}`}>
    <Button type="button" variant="ghost" size={size} onClick={() => void window.crumbs.openUrl(page)}>Get a key<Icon icon={LinkSquare02Icon} /></Button>
  </Tooltip>
}

interface KeyFormProps {
  provider: Exclude<AiProvider, 'private'>
  size?: 'sm'
  onConnected(): void
}

export function KeyForm({ provider, size, onConnected }: KeyFormProps) {
  const { saveSettings } = useAppData()
  const [address, setAddress] = useState('')
  const [found, setFound] = useState<ModelsFound | null>(null)
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [stage, setStage] = useState<'idle' | 'checking' | 'connected'>('idle')
  const [problem, setProblem] = useState('')
  const other = provider === 'other'
  const looksForModels = other && !found
  const filled = !other ? !!key.trim() : looksForModels ? !!address.trim() : !!model.trim()

  function changeServer(change: () => void) {
    change()
    setFound(null)
    setModel('')
    setProblem('')
  }

  async function look() {
    const server = await window.crumbs.findModels({ address: address.trim(), key: key.trim() })
    setAddress(server.address)
    setModel(server.suggested)
    setFound(server)
    setStage('idle')
  }

  async function connect() {
    await saveSettings({ aiEnabled: true, aiProvider: provider, aiAccess: 'key', aiKey: key.trim(), ...(found ? { aiBaseUrl: found.address, aiModel: model.trim() } : {}) })
    const result = await window.crumbs.checkAiConnection()
    if (!result.ok) throw new Error(result.error || (other
      ? 'That server did not answer. Check the address and the model, then connect again.'
      : `${serviceName(provider)} did not accept this key. Copy the whole key from your ${serviceName(provider)} account and paste it again.`))
    setStage('connected')
    onConnected()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!filled || stage !== 'idle') return
    setStage('checking')
    setProblem('')
    try {
      await (looksForModels ? look() : connect())
    } catch (error) {
      setStage('idle')
      setProblem(problemText(error))
    }
  }

  return <form className={styles.form} onSubmit={event => void submit(event)}>
    {other && <Input label="Address" value={address} placeholder="https://" spellCheck={false} autoComplete="off" className={styles.field} readOnly={stage !== 'idle'} onChange={event => changeServer(() => setAddress(event.target.value))} />}
    <Input label="Key" type="password" value={key} placeholder={other ? 'Paste your key, if the server needs one' : `Paste your ${serviceName(provider)} key`} spellCheck={false} autoComplete="off" className={styles.field}
      readOnly={stage !== 'idle'} onChange={event => changeServer(() => setKey(event.target.value))} error={(!found && problem) || undefined} />
    {!!found?.models.length && <ModelPicker label="Model" models={found.models} value={model} disabled={stage !== 'idle'} onChoose={next => { setModel(next); setProblem('') }} />}
    {found && !found.models.length && <Input label="Model" value={model} autoFocus spellCheck={false} autoComplete="off" className={styles.field} readOnly={stage !== 'idle'} description="This server does not list its models. Type the name."
      onChange={event => { setModel(event.target.value); setProblem('') }} />}
    {found && problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.actions}>
      <Button type="submit" size={size} loading={stage === 'checking'} disabled={!filled}>{stage === 'connected' ? <><Icon icon={Tick02Icon} />Connected</> : looksForModels ? 'Continue' : 'Connect'}</Button>
      {!other && <GetKey provider={provider} size={size} />}
    </div>
  </form>
}
