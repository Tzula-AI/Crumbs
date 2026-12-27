import { useEffect, useState } from 'react'
import type { Answer } from '@shared/types'
import { ArrowLeft01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Skeleton } from '@/components/arc/skeleton/skeleton'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { navigate } from '@/app/route'
import styles from './Answer.module.css'

export type AnswerState =
  | { status: 'idle' | 'loading' | 'off' }
  | { status: 'done'; answer: Answer }
  | { status: 'error'; message: string }

export function useAnswer(question: string, asking: boolean): { state: AnswerState; retry(): void } {
  const { settings } = useAppData()
  const [state, setState] = useState<AnswerState>({ status: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const aiReady = settings ? settings.hasKey && settings.aiEnabled : null

  useEffect(() => {
    if (!asking || !question || aiReady === null) return setState({ status: asking ? 'loading' : 'idle' })
    if (!aiReady) return setState({ status: 'off' })
    let current = true
    setState({ status: 'loading' })
    window.crumbs.ask(question).then(
      answer => { if (current) setState({ status: 'done', answer }) },
      error => { if (current) setState({ status: 'error', message: problemText(error) }) }
    )
    return () => { current = false }
  }, [question, asking, aiReady, attempt])

  return { state, retry: () => setAttempt(count => count + 1) }
}

export function AnswerPanel({ state, onRetry }: { state: AnswerState; onRetry(): void }) {
  return <section className={styles.answer} aria-label="Answer" aria-live="polite">
    {state.status === 'loading' && <Skeleton label="Thinking about your question" lines={3} className={styles.loading} />}
    {state.status === 'done' && <p className={styles.text}>{state.answer.text}</p>}
    {state.status === 'error' && <p className={styles.problem} role="alert">{state.message}</p>}
    {state.status === 'off' && <p className={styles.problem} role="alert">Questions need AI. Add a key and turn AI on in settings.</p>}
    <div className={styles.actions}>
      <Button variant="ghost" size="sm" onClick={() => navigate({ ask: false })}><Icon icon={ArrowLeft01Icon} />Back to search results</Button>
      {state.status === 'error' && <Button variant="secondary" size="sm" onClick={onRetry}>Ask again</Button>}
      {state.status === 'off' && <Button variant="secondary" size="sm" onClick={() => navigate({ settings: true })}>Open settings</Button>}
    </div>
  </section>
}
