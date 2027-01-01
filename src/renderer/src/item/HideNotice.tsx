import { useEffect, useState } from 'react'
import type { Item } from '@shared/types'
import { problemText } from '@/app/actions'
import { boardRoute, navigate, styleRoute } from '@/app/route'
import { afterSaving } from '@/app/unsaved'
import { Button } from '@/components/arc/button/button'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import styles from './ItemView.module.css'
import { TakenList, takenKinds } from './TakenWords'

const mostWordsShown = 3
const mostShown = 3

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
  const failed = (error: unknown) => toast({ type: 'error', title: 'Could not save your change', description: problemText(error) })
  const [showsAll, setShowsAll] = useState(false)
  const words = [
    ...(title ? [{ key: 'title', label: `Title “${title}”`, open: editButton('title') }] : []),
    ...(tags.length ? [{ key: 'tags', label: `Tags “${tags.join(', ')}”`, open: editButton('tags') }] : []),
    ...(note ? [{ key: 'note', label: 'Your note', open: editButton('note') }] : []),
    ...comments.map(({ text, page, number }) => ({ key: `comment ${page} ${number}`, label: `Comment “${text}”`, open: () => navigate({ markup: 'saved' }) })),
    ...(link ? [{ key: 'link', label: `Link “${link.replace(/^https?:\/\/(www\.)?/, '')}”`, open: () => showField('link')?.focus() }] : []),
    ...groups.map(group => ({
      key: group.id, label: `${takenKinds[group.kind]} “${group.name}”`,
      open: () => navigate(group.kind === 'board' ? boardRoute(group.id) : styleRoute(group.id))
    })),
    ...items.map(other => ({ key: other.id, label: `Your words on “${other.title}”`, open: () => navigate({ item: other.id }) }))
  ]
  const hasList = words.length > 0 || taken.length > 0
  const needsAnswer = hasList || left.places > 0 || left.isPending
  const shown = showsAll || words.length <= mostShown + 1 ? words : words.slice(0, mostShown)
  useEffect(() => {
    if (needsAnswer) return
    return () => void window.crumbs.closeHideNotice(id)
  }, [needsAnswer, id])

  return <div className={styles.unfinished} role="status">
    {hidesPart && <p><b>Part of this picture is hidden from now on.</b> Earlier copies may still show it.</p>}
    {hasList && <div className={styles.noticeWords}>
      {words.length > 0 && <>
        <p>These words are still shared. Change any that mention the hidden part:</p>
        <div className={styles.stillShared}>
          {shown.map(({ key, label, open }) => <button key={key} type="button" title={label} onClick={open}>{label}</button>)}
          {shown.length < words.length && <button type="button" onClick={() => setShowsAll(true)}>Show {words.length - shown.length} more</button>}
        </div>
      </>}
      {taken.length > 0 && <>
        <p>Crumbs took these words off, as they may mention the hidden part. Put back any you want to share. OK deletes the rest.</p>
        <TakenList taken={taken} nameOf={({ kind, ownerId, ownerName }) => ownerId === id || kind === 'board' || kind === 'style' ? takenKinds[kind] : `${takenKinds[kind]} on “${ownerName}”`} />
      </>}
    </div>}
    {hidesPart && left.isPending && <p>Crumbs is reading the covered picture, to see which of its common words also appear elsewhere.</p>}
    {hidesPart && left.places > 0 && <p>{leftText(left)}</p>}
    {hidesPart && <p>{isUnread
      ? 'Crumbs has not read this picture, so it cannot tell whether other titles, notes or boards mention the hidden part.'
      : 'Crumbs can only look for words it read from the picture. Other words about the hidden part may remain elsewhere.'}</p>}
    <span className={styles.fixes}><Button variant="secondary" size="sm" onClick={() => void afterSaving(() => window.crumbs.closeHideNotice(id)).catch(failed)}>OK</Button></span>
  </div>
}
