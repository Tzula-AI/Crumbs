import { useEffect, useState } from 'react'
import type { AgentConnection } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { Switch } from '@/components/arc/switch/switch'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { problemText } from '@/app/actions'
import { BrowserSteps } from '@/extension/BrowserSteps'
import { useBrowserExtension } from '@/extension/useBrowserExtension'
import { Copyable } from '@/ui/Copyable'
import styles from './SettingsDialog.module.css'

export function BrowserExtension() {
  const extension = useBrowserExtension()
  const [isAdding, setIsAdding] = useState(false)
  const { status, problem, connectedTo, cannotSeePagesIn, goesAwayIn, turn } = extension
  if (!status?.isSupported) return null
  const hasMore = !!connectedTo && status.browsersFound.length > 1

  return <>
    <Switch label="Browser extension" checked={status.isOn} onCheckedChange={turn} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    {connectedTo && <p className={styles.plain}>Connected to {connectedTo}.{goesAwayIn && ` ${goesAwayIn} removes the extension when it closes.`}</p>}
    {cannotSeePagesIn && <p className={styles.problem} role="alert">Crumbs cannot see pages in {cannotSeePagesIn} yet. Press the Crumbs button in the browser toolbar and allow it.</p>}
    {hasMore && !isAdding && <div><Button variant="secondary" size="sm" onClick={() => setIsAdding(true)}>Add to another browser</Button></div>}
    {status.isOn && (!connectedTo || (hasMore && isAdding)) && <BrowserSteps extension={extension} />}
  </>
}

export function SendToAntigravity({ isOn, onTurn }: { isOn: boolean; onTurn(isOn: boolean): void }) {
  const [isInstalled, setIsInstalled] = useState<boolean | null>(null)
  useEffect(() => { void window.crumbs.isAgentInstalled('antigravity').then(setIsInstalled, () => setIsInstalled(false)) }, [])

  return <>
    <Switch label="Send to Antigravity" checked={isOn} disabled={!isOn && !isInstalled} onCheckedChange={onTurn} />
    {isInstalled !== null && <p className={styles.plain}>{isInstalled
      ? 'Adds Antigravity to "Send to agent". You check the prompt there and send it yourself. This does not let Antigravity into your library.'
      : 'Needs the Antigravity desktop app, which is not installed on this computer.'}</p>}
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
    <Copyable label="Antigravity" text={connection.antigravityCommand} />
    <Copyable label="Claude app, Cursor, Kiro and others" text={connection.config} />
    <Switch label="Connect by web address" checked={http.isOn} onCheckedChange={isOn => { setToken(''); void window.crumbs.setAgentHttpOn(isOn).then(changed, failed) }} />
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
