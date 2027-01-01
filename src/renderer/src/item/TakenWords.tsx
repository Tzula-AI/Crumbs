import { useEffect, useState } from 'react'
import type { TakenWords } from '@shared/types'
import { problemText } from '@/app/actions'
import { ignoreSecondClick } from '@/app/second-click'
import { afterSaving } from '@/app/unsaved'
import { Button } from '@/components/arc/button/button'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import styles from './ItemView.module.css'

export const takenKinds: Record<TakenWords['kind'], string> = { title: 'Title', tags: 'Tags', note: 'Note', board: 'Board', style: 'Style' }

export function TakenList({ taken, nameOf, canDelete = false }: { taken: TakenWords[]; nameOf(words: TakenWords): string; canDelete?: boolean }) {
  const { toast } = useToastStack()
  const failed = (error: unknown) => toast({ type: 'error', title: 'Could not save your change', description: problemText(error) })
  const putBack = (id: string) => void afterSaving(() => window.crumbs.putBackTaken(id)).then(typedInstead => {
    if (typedInstead && !canDelete) toast({ title: 'Earlier words are kept', description: `“${typedInstead}” waits where it was, not shared. Put it back or delete it there.` })
  }, failed)
  return <ul className={styles.taken}>{taken.map(entry => {
    const words = entry.words.join(', ')
    const name = nameOf(entry)
    const label = `${name.charAt(0).toLowerCase()}${name.slice(1)} ${words.slice(0, 60)}`
    return <li key={entry.id}>
      <span><b>{name}</b> {words}</span>
      <span className={styles.takenActions}>
        <Button variant="secondary" size="sm" aria-label={`Put back ${label}`} onClick={event => { ignoreSecondClick(event); putBack(entry.id) }}>Put back</Button>
        {canDelete && <Button variant="ghost" size="sm" aria-label={`Delete ${label}`} onClick={event => { ignoreSecondClick(event); void afterSaving(() => window.crumbs.deleteTaken(entry.id)).catch(failed) }}>Delete</Button>}
      </span>
    </li>
  })}</ul>
}

function nameHere({ kind, isReplaced }: TakenWords): string {
  const name = kind === 'board' || kind === 'style' ? 'Name' : takenKinds[kind]
  return isReplaced ? `Earlier ${name.toLowerCase()}` : name
}

export function TakenOff({ ownerId }: { ownerId: string }) {
  const [found, setFound] = useState<{ ownerId: string; taken: TakenWords[] }>({ ownerId, taken: [] })
  useEffect(() => {
    let current = true
    const load = () => void window.crumbs.takenOff(ownerId).then(taken => { if (current) setFound({ ownerId, taken }) }, () => undefined)
    load()
    const stop = window.crumbs.onLibraryChange(load)
    return () => { current = false; stop() }
  }, [ownerId])
  if (found.ownerId !== ownerId || !found.taken.length) return null
  return <div className={styles.unfinished} role="status">
    {found.taken.every(({ isReplaced }) => isReplaced)
      ? <p><b>Earlier words wait here,</b> as you put other words back in their place. They are not shared.</p>
      : <p><b>Crumbs took words off here,</b> as they may mention a part you hid in a picture. They are not shared.</p>}
    <div className={styles.noticeWords}><TakenList taken={found.taken} nameOf={nameHere} canDelete /></div>
  </div>
}
