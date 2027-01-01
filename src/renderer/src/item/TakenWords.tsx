import { useEffect, useState } from 'react'
import type { TakenWords } from '@shared/types'
import { problemText } from '@/app/actions'
import { Button } from '@/components/arc/button/button'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import styles from './ItemView.module.css'

export const takenKinds: Record<TakenWords['kind'], string> = { title: 'Title', tags: 'Tags', note: 'Note', board: 'Board', style: 'Style' }

export function TakenList({ taken, nameOf, canDelete = false }: { taken: TakenWords[]; nameOf(words: TakenWords): string; canDelete?: boolean }) {
  const { toast } = useToastStack()
  const failed = (error: unknown) => toast({ type: 'error', title: 'Could not save your change', description: problemText(error) })
  return <ul className={styles.taken}>{taken.map(entry => {
    const words = entry.words.join(', ')
    const name = nameOf(entry)
    const label = `${name.charAt(0).toLowerCase()}${name.slice(1)} ${words.slice(0, 60)}`
    return <li key={entry.id}>
      <span><b>{name}</b> {words}</span>
      <span className={styles.takenActions}>
        <Button variant="secondary" size="sm" aria-label={`Put back ${label}`} onClick={() => void window.crumbs.putBackTaken(entry.id).catch(failed)}>Put back</Button>
        {canDelete && <Button variant="ghost" size="sm" aria-label={`Delete ${label}`} onClick={() => void window.crumbs.deleteTaken(entry.id).catch(failed)}>Delete</Button>}
      </span>
    </li>
  })}</ul>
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
    <p><b>Crumbs took words off here,</b> as they may mention a part you hid in a picture. They are not shared.</p>
    <div className={styles.noticeWords}><TakenList taken={found.taken} nameOf={({ kind }) => kind === 'board' || kind === 'style' ? 'Name' : takenKinds[kind]} canDelete /></div>
  </div>
}
