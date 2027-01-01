import { useEffect } from 'react'
import type { Item } from '@shared/types'
import { boardRoute, navigate, styleRoute } from '@/app/route'
import { Button } from '@/components/arc/button/button'
import styles from './ItemView.module.css'

const editButton = (name: string) => () => {
  const field = document.querySelector<HTMLElement>(`[data-words="${name}"]`)
  const edit = field?.querySelector<HTMLElement>('input, textarea') ?? field?.querySelector('button')
  field?.scrollIntoView({ block: 'nearest' })
  edit?.focus()
  if (edit instanceof HTMLButtonElement) edit.click()
}

export function HideNotice({ id, notice: { title, tags, note, groups } }: { id: string; notice: NonNullable<Item['hideNotice']> }) {
  const words = [
    ...(title ? [{ key: 'title', label: `Title “${title}”`, open: editButton('title') }] : []),
    ...(tags.length ? [{ key: 'tags', label: `Tags “${tags.join(', ')}”`, open: editButton('tags') }] : []),
    ...(note ? [{ key: 'note', label: 'Your note', open: editButton('note') }] : []),
    ...groups.map(group => ({
      key: group.id, label: `${group.kind === 'board' ? 'Board' : 'Style'} “${group.name}”`,
      open: () => navigate(group.kind === 'board' ? boardRoute(group.id) : styleRoute(group.id))
    }))
  ]
  const hasWords = words.length > 0
  useEffect(() => {
    if (hasWords) return
    return () => void window.crumbs.closeHideNotice(id)
  }, [hasWords, id])

  return <div className={styles.unfinished} role="status">
    <p><b>Part of this picture is hidden from now on.</b> Earlier copies may still show it.</p>
    {hasWords && <>
      <p>These words are still shared. Change any that mention the hidden part:</p>
      <div className={styles.stillShared}>{words.map(({ key, label, open }) => <button key={key} type="button" title={label} onClick={open}>{label}</button>)}</div>
    </>}
    <span className={styles.fixes}><Button variant="secondary" size="sm" onClick={() => void window.crumbs.closeHideNotice(id)}>OK</Button></span>
  </div>
}
