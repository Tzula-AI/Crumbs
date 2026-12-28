import { useEffect, useState } from 'react'
import type { AgentConnection, ExtensionStatus } from '@shared/types'
import { Copy01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Switch } from '@/components/arc/switch/switch'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { problemText } from '@/app/actions'
import styles from './SettingsDialog.module.css'

function Copyable({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  return <div className={styles.copyable}>
    <span className={styles.copyLabel}>{label}</span>
    <pre tabIndex={0}><code>{text}</code></pre>
    <Tooltip content={copied ? 'Copied' : 'Copy'}>
      <Button variant="ghost" size="sm" iconOnly aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) })}>
        <Icon icon={copied ? Tick02Icon : Copy01Icon} />
      </Button>
    </Tooltip>
  </div>
}

export function BrowserExtension() {
  const [status, setStatus] = useState<ExtensionStatus | null>(null)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    void window.crumbs.extensionStatus().then(setStatus)
    return window.crumbs.onExtensionChange(setStatus)
  }, [])

  if (!status?.isSupported) return null
  const blind = status.connected.filter(entry => !entry.canReadPages)

  return <>
    <Switch label="Browser extension" checked={status.isOn}
      onCheckedChange={isOn => void window.crumbs.setExtensionOn(isOn).then(next => { setStatus(next); setProblem('') }, error => setProblem(problemText(error)))} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    {status.isOn && status.connected.length > 0 && <p className={styles.plain}>Connected to {status.connected.map(entry => entry.browser).join(' and ')}.</p>}
    {status.isOn && blind.length > 0 && <p className={styles.problem} role="alert">Crumbs cannot see pages in {blind.map(entry => entry.browser).join(' and ')} yet. Press the Crumbs button in the browser toolbar and allow it.</p>}
    {status.isOn && status.connected.length === 0 && <div className={styles.steps}>
      <ol>
        <li>Open <code>chrome://extensions</code> in your browser.</li>
        <li>Turn on Developer mode.</li>
        <li>Press Load unpacked and choose this folder.</li>
      </ol>
      <Copyable label="Folder" text={status.folder} />
      <div><Button variant="secondary" size="sm" onClick={() => void window.crumbs.showExtensionFolder().catch(error => setProblem(problemText(error)))}>Show folder</Button></div>
    </div>}
  </>
}

export function AgentDetails() {
  const [connection, setConnection] = useState<AgentConnection | null>(null)
  const [token, setToken] = useState('')
  const [problem, setProblem] = useState('')
  const failed = (error: unknown) => setProblem(problemText(error))
  const changed = (next: AgentConnection) => { setConnection(next); setProblem('') }

  useEffect(() => { void window.crumbs.agentConnection().then(setConnection, failed) }, [])

  if (!connection) return problem ? <p className={styles.problem} role="alert">{problem}</p> : null
  const { http } = connection

  return <>
    <Copyable label="Claude Code" text={connection.claudeCommand} />
    <Copyable label="Codex" text={connection.codexCommand} />
    <Copyable label="Cursor, Kiro and others" text={connection.config} />
    <Switch label="Use from another computer" checked={http.isOn} onCheckedChange={isOn => { setToken(''); void window.crumbs.setAgentHttpOn(isOn).then(changed, failed) }} />
    {(problem || http.problem) && <p className={styles.problem} role="alert">{problem || http.problem}</p>}
    {http.isOn && <>
      <Copyable label="Address" text={http.address} />
      {token && <>
        <Copyable label="Token" text={token} />
        <p className={styles.plain}>Copy it now. Crumbs does not show it again.</p>
      </>}
      <div className={styles.actions}>
        <Tooltip content={http.hasToken ? 'The token in use now stops working' : 'Agents need it to connect'}>
          <Button variant="secondary" size="sm" onClick={() => void window.crumbs.makeAgentToken().then(made => { setToken(made); changed({ ...connection, http: { ...http, hasToken: true } }) }, failed)}>{http.hasToken ? 'Make a new token' : 'Make a token'}</Button>
        </Tooltip>
        {http.hasToken && <Button variant="ghost" size="sm" onClick={() => { setToken(''); void window.crumbs.revokeAgentToken().then(changed, failed) }}>Remove token</Button>}
      </div>
    </>}
  </>
}
