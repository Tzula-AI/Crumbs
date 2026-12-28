import { useEffect, useState } from 'react'
import type { AgentConnection, ExtensionStatus } from '@shared/types'
import { Copy01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Switch } from '@/components/arc/switch/switch'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { problemText } from '@/app/actions'
import styles from './SettingsDialog.module.css'

export function useCopy(text: string): [boolean, () => void] {
  const [copied, setCopied] = useState(false)
  return [copied, () => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) })]
}

export function Copyable({ label, text }: { label: string; text: string }) {
  const [copied, copy] = useCopy(text)
  return <div className={styles.copyable}>
    <span className={styles.copyLabel}>{label}</span>
    <pre tabIndex={0}><code>{text}</code></pre>
    <Tooltip content={copied ? 'Copied' : 'Copy'}>
      <Button variant="ghost" size="sm" iconOnly aria-label={`Copy ${label}`} onClick={copy}>
        <Icon icon={copied ? Tick02Icon : Copy01Icon} />
      </Button>
    </Tooltip>
  </div>
}

export interface ExtensionSetup {
  status: ExtensionStatus | null
  problem: string
  connectedTo: string
  cannotSeePagesIn: string
  turn(isOn: boolean): void
  showFolder(): void
}

export function useBrowserExtension(): ExtensionSetup {
  const [status, setStatus] = useState<ExtensionStatus | null>(null)
  const [problem, setProblem] = useState('')
  const failed = (error: unknown) => setProblem(problemText(error))

  useEffect(() => {
    void window.crumbs.extensionStatus().then(setStatus)
    return window.crumbs.onExtensionChange(setStatus)
  }, [])

  const connected = status?.isOn ? status.connected : []
  return {
    status, problem,
    connectedTo: connected.map(entry => entry.browser).join(' and '),
    cannotSeePagesIn: connected.filter(entry => !entry.canReadPages).map(entry => entry.browser).join(' and '),
    turn: isOn => void window.crumbs.setExtensionOn(isOn).then(next => { setStatus(next); setProblem('') }, failed),
    showFolder: () => void window.crumbs.showExtensionFolder().catch(failed)
  }
}

export function SafariSteps({ folder }: { folder: string }) {
  const [problem, setProblem] = useState('')
  return <div className={styles.steps}>
    <p className={styles.plain}>Safari removes the extension when you quit Safari, and after 24 hours. Repeat steps 2 to 4 to add it again.</p>
    <ol>
      <li>In Safari, open Settings, then Advanced, and turn on Show features for web developers.</li>
      <li>Open Developer in the same window and press Add Temporary Extension. Safari may ask for your password.</li>
      <li>Press Shift, Command and G together, paste this folder, press Return, then Select.</li>
      <li>Press the Crumbs button in the Safari toolbar and allow it on every website.</li>
    </ol>
    <Copyable label="Safari folder" text={folder} />
    <div><Button variant="secondary" size="sm" onClick={() => void window.crumbs.showExtensionFolder('Safari').catch((error: unknown) => setProblem(problemText(error)))}>Show Safari folder</Button></div>
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
  </div>
}

export function BrowserExtension() {
  const { status, problem, connectedTo, cannotSeePagesIn, turn, showFolder } = useBrowserExtension()
  if (!status?.isSupported) return null

  const hasSafariSteps = !!status.safariFolder && !status.connected.some(({ browser }) => browser === 'Safari')

  return <>
    <Switch label="Browser extension" checked={status.isOn} onCheckedChange={turn} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    {connectedTo && <p className={styles.plain}>Connected to {connectedTo}.</p>}
    {cannotSeePagesIn && <p className={styles.problem} role="alert">Crumbs cannot see pages in {cannotSeePagesIn} yet. Press the Crumbs button in the browser toolbar and allow it.</p>}
    {status.isOn && status.connected.length === 0 && <div className={styles.steps}>
      <ol>
        <li>Open <code>chrome://extensions</code> in your browser.</li>
        <li>Turn on Developer mode.</li>
        <li>Press Load unpacked and choose this folder.</li>
      </ol>
      <Copyable label="Folder" text={status.folder} />
      <div><Button variant="secondary" size="sm" onClick={showFolder}>Show folder</Button></div>
    </div>}
    {hasSafariSteps && <details className={styles.advanced}>
      <summary>Use it in Safari</summary>
      <SafariSteps folder={status.safariFolder} />
    </details>}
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
