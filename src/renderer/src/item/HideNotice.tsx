import { useEffect } from 'react'
import type { Item, TakenWords } from '@shared/types'
import { problemText } from '@/app/actions'
import { boardRoute, navigate, styleRoute } from '@/app/route'
import { Button } from '@/components/arc/button/button'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import styles from './ItemView.module.css'

const kinds: Record<TakenWords['kind'], string> = { title: 'Title', tags: 'Tags', note: 'Note', board: 'Board', style: 'Style' }

const mostWordsShown = 3

function leftText({ words, places }: NonNullable<Item['hideNotice']>['left']): string {
  const shown = words.slice(0, mostWordsShown).map(word => `“${word}”`)
  const more = words.length - shown.length
  const parts = more ? [...shown, more === 1 ? '1 more word' : `${more} more words`] : shown
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  return `${list} also ${parts.length > 1 ? 'appear' : 'appears'} in ${places === 1 ? '1 other title, tag, note or board' : `${places} other titles, tags, notes or boards`}.`
}

function showField(name: string): HTMLElement | null {
  const field = document.querySelector<HTMLElement>(`[data-words="${name}"]`)
  field?.scrollIntoView({ block: 'nearest' })
  return field?.querySelector<HTMLElement>('input, textarea') ?? field?.querySelector('button') ?? null
}

const editButton = (name: string) => () => {
  const edit = showField(name)
  edit?.focus()
  if (edit instanceof HTMLButtonElement) edit.click()
}

export function HideNotice({ item, notice: { title, tags, note, link, groups, items, taken, left, isUnread } }: { item: Item; notice: NonNullable<Item['hideNotice']> }) {
  const { id, hidesPart, comments } = item
  const { toast } = useToastStack()
  const words = [
    ...(title ? [{ key: 'title', label: `Title “${title}”`, open: editButton('title') }] : []),
    ...(tags.length ? [{ key: 'tags', label: `Tags “${tags.join(', ')}”`, open: editButton('tags') }] : []),
    ...(note ? [{ key: 'note', label: 'Your note', open: editButton('note') }] : []),
    ...comments.map(({ text, page, number }) => ({ key: `comment ${page} ${number}`, label: `Comment “${text}”`, open: () => navigate({ markup: 'saved' }) })),
    ...(link ? [{ key: 'link', label: `Link “${link.replace(/^https?:\/\/(www\.)?/, '')}”`, open: () => showField('link')?.focus() }] : []),
    ...groups.map(group => ({
      key: group.id, label: `${kinds[group.kind]} “${group.name}”`,
      open: () => navigate(group.kind === 'board' ? boardRoute(group.id) : styleRoute(group.id))
    })),
    ...items.map(other => ({ key: other.id, label: `Your words on “${other.title}”`, open: () => navigate({ item: other.id }) }))
  ]
  const hasList = words.length > 0 || taken.length > 0
  const needsAnswer = hasList || left.places > 0
  useEffect(() => {
    if (needsAnswer) return
    return () => void window.crumbs.closeHideNotice(id)
  }, [needsAnswer, id])
  const putBack = (takenId: string) => void window.crumbs.putBackHidden(id, takenId).catch(error => toast({ type: 'error', title: 'Could not put that back', description: problemText(error) }))

  return <div className={styles.unfinished} role="status">
    {hidesPart && <p><b>Part of this picture is hidden from now on.</b> Earlier copies may still show it.</p>}
    {hasList && <div className={styles.noticeWords}>
      {taken.length > 0 && <>
        <p>Crumbs took these words off, as they may mention the hidden part. Put back any you want to share. OK deletes the rest.</p>
        <ul className={styles.taken}>{taken.map(({ id: takenId, kind, words: old, ownerId, ownerName }) => {
          const isElsewhere = ownerId !== '' && kind !== 'board' && kind !== 'style'
          const name = isElsewhere ? `${kinds[kind]} on “${ownerName}”` : kinds[kind]
          return <li key={takenId}>
            <span><b>{name}</b> {old.join(', ')}</span>
            <Button variant="secondary" size="sm" aria-label={`Put back ${name.charAt(0).toLowerCase()}${name.slice(1)} ${old.join(', ').slice(0, 60)}`} onClick={() => putBack(takenId)}>Put back</Button>
          </li>
        })}</ul>
      </>}
      {words.length > 0 && <>
        <p>These words are still shared. Change any that mention the hidden part:</p>
        <div className={styles.stillShared}>{words.map(({ key, label, open }) => <button key={key} type="button" title={label} onClick={open}>{label}</button>)}</div>
      </>}
    </div>}
    {hidesPart && left.places > 0 && <p>{leftText(left)}</p>}
    {hidesPart && <p>{isUnread
      ? 'Crumbs has not read this picture, so it cannot tell whether other titles, notes or boards mention the hidden part.'
      : 'Crumbs looked for the same words elsewhere. A description in other words may remain.'}</p>}
    <span className={styles.fixes}><Button variant="secondary" size="sm" onClick={() => void window.crumbs.closeHideNotice(id)}>OK</Button></span>
  </div>
}
