import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { Item } from '@shared/types'
import { Add01Icon, ArrowUp02Icon, Cancel01Icon, StopIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { AddFromLibrary } from '@/boards/AddFromLibrary'
import { ITEM_DRAG_TYPE } from '@/library/Tile'
import { Waveform } from '@/ui/Waveform'
import { chatDraft, useDraft } from './store'
import styles from './Chat.module.css'

export function Thumb({ item }: { item: Item }) {
  if (item.thumb) return <img src={item.thumb} alt="" draggable={false} style={{ backgroundColor: item.colorsByDominance[0] }} />
  if (item.type === 'sound') return <Waveform bars={item.waveform} className={styles.thumbWave} />
  return <span className={styles.thumbText}>{item.note || item.title}</span>
}

interface ComposerProps {
  isBusy: boolean
  problem: string
  onSend(): void
  onStop(): void
}

export function Composer({ isBusy, problem, onSend, onStop }: ComposerProps) {
  const draft = useDraft()
  const field = useRef<HTMLTextAreaElement>(null)
  const [over, setOver] = useState(false)
  const attached = useMemo(() => new Set(draft.items.map(item => item.id)), [draft.items])
  const canSend = !isBusy && !!draft.text.trim()

  useLayoutEffect(() => {
    const node = field.current
    if (!node) return
    node.style.height = '0'
    node.style.height = `${Math.min(node.scrollHeight, 200)}px`
  }, [draft.text])

  useEffect(() => { field.current?.focus({ preventScroll: true }) }, [draft.focus])

  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(ITEM_DRAG_TYPE)
  function onDrop(event: DragEvent) {
    if (!accepts(event)) return
    event.preventDefault()
    setOver(false)
    const ids = JSON.parse(event.dataTransfer.getData(ITEM_DRAG_TYPE)) as string[]
    void Promise.all(ids.map(id => window.crumbs.get(id))).then(found => chatDraft.attach(found.filter(item => item !== null)))
  }

  return <form className={styles.composer} data-over={over || undefined}
    onSubmit={event => { event.preventDefault(); if (canSend) onSend() }}
    onDragOver={event => { if (accepts(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true) } }}
    onDragLeave={() => setOver(false)} onDrop={onDrop}>
    {(draft.items.length > 0 || draft.about) && <ul className={styles.attached} aria-label="Asking about">
      {draft.about && <li className={styles.subject}>
        <span>{draft.about.name}</span>
        <button type="button" aria-label={`Remove ${draft.about.name}`} onClick={() => chatDraft.setAbout(null)}><Icon icon={Cancel01Icon} size={14} /></button>
      </li>}
      {draft.items.map(item => <li key={item.id} className={styles.attachment}>
        <Thumb item={item} />
        <button type="button" aria-label={`Remove ${item.title || 'Untitled'}`} onClick={() => chatDraft.detach(item.id)}><Icon icon={Cancel01Icon} size={14} /></button>
      </li>)}
    </ul>}
    <textarea ref={field} className={styles.field} rows={1} aria-label="Question" placeholder={over ? 'Drop to ask about it' : 'Ask about what you have saved'} value={draft.text}
      onChange={event => chatDraft.write(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (canSend) onSend() }
      }} />
    <div className={styles.composerTools}>
      <AddFromLibrary align="start" chosen={attached} onToggle={item => attached.has(item.id) ? chatDraft.detach(item.id) : chatDraft.attach([item])}
        trigger={<Button type="button" variant="ghost" size="sm"><Icon icon={Add01Icon} />Add saved items</Button>} />
      {isBusy
        ? <Tooltip content="Stop"><Button type="button" size="sm" iconOnly aria-label="Stop" onClick={onStop}><Icon icon={StopIcon} /></Button></Tooltip>
        : <Tooltip content="Send"><Button type="submit" size="sm" iconOnly aria-label="Send" disabled={!canSend}><Icon icon={ArrowUp02Icon} /></Button></Tooltip>}
    </div>
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
  </form>
}
