import { memo, useMemo, useState } from 'react'
import type { ChatChange, ChatMessage, Item } from '@shared/types'
import { Copy01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { useBoardPicker } from '@/app/pickers'
import { itemSequence, morph } from '@/app/morph'
import { boardRoute, navigate, styleRoute } from '@/app/route'
import { useTileActions } from '@/library/Library'
import { Masonry } from '@/library/Masonry'
import { TileActionsContext } from '@/library/Tile'
import type { TileActions } from '@/library/Tile'
import { useAskName } from '@/ui/menu'
import { Thumb } from './Composer'
import { plainText } from './markdown'
import { Rich } from './Rich'
import styles from './Chat.module.css'

const FIRST_SHOWN = 8

export const Question = memo(function Question({ message }: { message: ChatMessage }) {
  return <div className={styles.question}>
    <h2 className="sr-only">You asked</h2>
    {(message.attachedItems.length > 0 || message.about) && <ul className={styles.asked} aria-label="Asked about">
      {message.about && <li className={styles.subject}><span>{message.about.name}</span></li>}
      {message.attachedItems.map(item => <li key={item.id}>
        <button type="button" className={styles.attachment} aria-label={item.title || 'Untitled'} onClick={event => { morph.from(item.id, event.currentTarget); navigate({ item: item.id }) }}><Thumb item={item} /></button>
      </li>)}
    </ul>}
    <p className={styles.bubble}>{message.text}</p>
  </div>
})

function Pictures({ items, viewport }: { items: Item[]; viewport: HTMLElement | null }) {
  const [showsAll, setShowsAll] = useState(false)
  const base = useTileActions(items)
  const shown = useMemo(() => showsAll || items.length <= FIRST_SHOWN + 1 ? items : items.slice(0, FIRST_SHOWN), [items, showsAll])
  const actions = useMemo<TileActions>(() => ({
    ...base,
    open(item, picture) { itemSequence.set(items.map(entry => entry.id)); base.open(item, picture) }
  }), [base, items])
  return <TileActionsContext.Provider value={actions}>
    <div className={styles.pictures}><Masonry items={shown} viewport={viewport} label="Saved items in this answer" /></div>
    {shown.length < items.length && <Button variant="secondary" size="sm" className={styles.more} onClick={() => setShowsAll(true)}>Show all {items.length}</Button>}
  </TileActionsContext.Provider>
}

function Changes({ changes, canUndo, onUndo }: { changes: ChatChange[]; canUndo: boolean; onUndo(id: string): void }) {
  return <ul className={styles.changes} aria-label="What changed">
    {changes.map(({ id, text, group, isUndone }) => <li key={id} data-undone={isUndone || undefined}>
      <span>{isUndone ? `Undone: ${text}` : text}</span>
      {!isUndone && group && <Button variant="secondary" size="sm" onClick={() => navigate(group.kind === 'board' ? boardRoute(group.id) : styleRoute(group.id))}>Open {group.kind}</Button>}
      {!isUndone && canUndo && <Button variant="ghost" size="sm" aria-label={`Undo: ${text}`} onClick={() => onUndo(id)}>Undo</Button>}
    </li>)}
  </ul>
}

interface ReplyProps {
  message: ChatMessage
  viewport: HTMLElement | null
  isLast: boolean
  boardName: string
  onRetry(): void
  onUndo(changeId: string): void
}

export const Reply = memo(function Reply({ message, viewport, isLast, boardName, onRetry, onUndo }: ReplyProps) {
  const { toast } = useToastStack()
  const pickBoard = useBoardPicker()
  const askName = useAskName()
  const ended = message.state === 'done' || message.state === 'stopped' || message.state === 'failed'
  const failed = (error: unknown) => toast({ type: 'error', title: 'Could not make the board', description: problemText(error) })
  const makeBoard = (anchor: Element) => askName(anchor, {
    label: 'Board name', action: 'Create', value: boardName,
    onSubmit: name => void window.crumbs.createBoard(name, message.items.map(item => item.id)).then(
      board => toast({ title: `Made ${board.name}`, action: { label: 'Open board', onClick: () => navigate(boardRoute(board.id)) } }), failed)
  })

  return <div className={styles.reply} aria-busy={!ended}>
    <h2 className="sr-only">Answer</h2>
    {message.state === 'searching' && <p className={styles.searching} role="status">Looking through your library</p>}
    {message.text && <Rich text={message.text} />}
    {message.state === 'stopped' && <p className={styles.quiet}>Stopped.</p>}
    {message.state === 'failed' && <p className={styles.problem} role="alert">{message.error}</p>}
    {ended && isLast && message.state !== 'done' && <div className={styles.replyTools}>
      <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>
      {/settings/i.test(message.error) && <Button variant="secondary" size="sm" onClick={() => navigate({ settings: true })}>Open settings</Button>}
    </div>}
    {message.changes.length > 0 && <Changes changes={message.changes} canUndo={ended} onUndo={onUndo} />}
    {ended && message.items.length > 0 && <Pictures items={message.items} viewport={viewport} />}
    {message.state === 'done' && <div className={styles.replyTools}>
      {message.items.length > 0 && message.changes.every(change => change.isUndone) && <>
        <Button variant="secondary" size="sm" onClick={event => makeBoard(event.currentTarget)}>Make a board</Button>
        <Button variant="ghost" size="sm" onClick={event => pickBoard(message.items, event.currentTarget)}>Add to board</Button>
      </>}
      <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(plainText(message.text)).then(() => toast({ title: 'Copied' }))}><Icon icon={Copy01Icon} />Copy</Button>
    </div>}
  </div>
})
