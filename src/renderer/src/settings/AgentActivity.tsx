import { useCallback, useEffect, useState } from 'react'
import type { AgentActivity as Activity } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { problemText } from '@/app/actions'
import { dayText } from '@/ui/format'
import styles from './SettingsDialog.module.css'

export function AgentActivity() {
  const [activity, setActivity] = useState<Activity[]>([])
  const [problem, setProblem] = useState('')
  const load = useCallback(() => void window.crumbs.agentActivity().then(setActivity, () => undefined), [])

  useEffect(() => {
    load()
    return window.crumbs.onLibraryChange(load)
  }, [load])

  const undo = (id: string) => void window.crumbs.undoAgentChange(id).then(() => { setProblem(''); load() }, error => setProblem(problemText(error)))

  if (!activity.length) return null
  return <details className={styles.advanced}>
    <summary>What agents did</summary>
    <div>
      {problem && <p className={styles.problem} role="alert">{problem}</p>}
      <ul className={styles.activity}>
        {activity.map(({ id, agent, text, at, isUndone }) => <li key={id} className={styles.row}>
          <span>{text}<small>{agent}, {dayText(at)}</small></span>
          {isUndone ? <span className={styles.value}>Undone</span> : <Button variant="ghost" size="sm" aria-label={`Undo: ${text}`} onClick={() => undo(id)}>Undo</Button>}
        </li>)}
      </ul>
    </div>
  </details>
}
