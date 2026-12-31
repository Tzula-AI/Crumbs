import { useEffect, useRef } from 'react'
import { Delete02Icon } from '@hugeicons/core-free-icons'
import { mostWritten, type ItemComment, type Mark, type MarkColor } from '@shared/marks'
import { Button } from '@/components/arc/button/button'
import { Icon } from '@/components/arc/lib/icons'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { inkOf, onInk } from './shapes'
import styles from './Comments.module.css'

function Pin({ number, color }: { number: number; color: MarkColor }) {
  return <i className={styles.pin} style={{ background: inkOf[color], color: onInk[color] }}>{number}</i>
}

interface CommentsProps {
  comments: Extract<Mark, { kind: 'comment' }>[]
  selectedId: string
  wanted: { id: string } | null
  onSelect(id: string): void
  onWrite(id: string, text: string): void
  onDelete(id: string): void
}

export function Comments({ comments, selectedId, wanted, onSelect, onWrite, onDelete }: CommentsProps) {
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (wanted) list.current?.querySelector<HTMLTextAreaElement>(`[data-comment="${CSS.escape(wanted.id)}"] textarea`)?.focus()
  }, [wanted])

  return <aside className={styles.panel} aria-label="Comments">
    <h2>Comments</h2>
    {comments.length === 0 && <p className={styles.empty}>Click the picture to add one.</p>}
    <ol ref={list} className={styles.list}>
      {comments.map((mark, index) => <li key={mark.id} data-comment={mark.id} data-selected={mark.id === selectedId || undefined}>
        <Pin number={index + 1} color={mark.color} />
        <textarea aria-label={`Comment ${index + 1}`} rows={1} maxLength={mostWritten} value={mark.text} placeholder="Write a comment"
          onFocus={() => onSelect(mark.id)} onChange={event => onWrite(mark.id, event.target.value)} />
        <Tooltip content="Delete"><Button variant="ghost" size="sm" iconOnly aria-label={`Delete comment ${index + 1}`} onClick={() => onDelete(mark.id)}><Icon icon={Delete02Icon} /></Button></Tooltip>
      </li>)}
    </ol>
  </aside>
}

export function WrittenComments({ comments }: { comments: readonly ItemComment[] }) {
  return <ol className={styles.written}>
    {comments.map(({ number, color, text }) => <li key={number}><Pin number={number} color={color} /><p>{text}</p></li>)}
  </ol>
}
