import { createContext, memo, useContext } from 'react'
import type { DragEvent, MouseEvent } from 'react'
import type { Item } from '@shared/types'
import { Alert02Icon, FolderAddIcon, MusicNote01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { selection, useIsSelected } from '@/app/selection'
import { ServiceLogo, musicServiceOf } from '@/ui/brand'
import { textLines, tileKind } from './layout'
import type { Box } from './layout'
import styles from './Tile.module.css'

export const ITEM_DRAG_TYPE = 'application/x-magpie-items'

export interface TileActions {
  open(item: Item, picture: Element | null): void
  menu(item: Item, at: { x: number; y: number }): void
  addToBoard(items: Item[], anchor: Element): void
  retry(item: Item): void
}

export const TileActionsContext = createContext<TileActions | null>(null)

function TileContent({ item, width }: { item: Item; width: number }) {
  const kind = tileKind(item)
  const tint = item.colorsByDominance[0]
  if (kind === 'picture') return <img className={styles.picture} src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} style={{ backgroundColor: tint }} />
  if (kind === 'music') {
    const service = musicServiceOf(item.url, item.source)
    return <>
      {item.thumb
        ? <img className={styles.artwork} src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} style={{ backgroundColor: tint, height: width }} />
        : <span className={styles.artwork} style={{ height: width }}><Icon icon={MusicNote01Icon} size={20} /></span>}
      <span className={styles.song}>
        <span className={styles.songText}><span className={styles.songTitle}>{item.title}</span><span className={styles.songArtist}>{item.artist}</span></span>
        {service && <ServiceLogo service={service} />}
      </span>
    </>
  }
  const clamp = { WebkitLineClamp: textLines(item, width) }
  if (kind === 'note') return <span className={styles.note} style={clamp}>{item.note || item.title}</span>
  return <span className={styles.link}><span className={styles.linkTitle} style={clamp}>{item.title}</span><span className={styles.linkSource}>{item.source}</span></span>
}

export const Tile = memo(function Tile({ item, box, index }: { item: Item; box: Box; index: number }) {
  const actions = useContext(TileActionsContext)!
  const selected = useIsSelected(item.id)
  const kind = tileKind(item)

  function onClick(event: MouseEvent<HTMLButtonElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || selection.ids().length) selection.toggle(item.id)
    else actions.open(item, event.currentTarget.querySelector('img'))
  }

  function onDragStart(event: DragEvent) {
    const ids = selection.has(item.id) ? selection.ids() : [item.id]
    event.dataTransfer.setData(ITEM_DRAG_TYPE, JSON.stringify(ids))
    event.dataTransfer.effectAllowed = 'copy'
  }

  const label = kind === 'music' && item.artist ? `${item.title} by ${item.artist}` : item.title || (kind === 'note' ? item.note : 'Untitled')

  return <div className={styles.tile} data-index={index} data-id={item.id} data-kind={kind} data-selected={selected || undefined}
    style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
    draggable onDragStart={onDragStart}
    onContextMenu={event => { event.preventDefault(); actions.menu(item, { x: event.clientX, y: event.clientY }) }}>
    <button type="button" className={styles.open} aria-label={label} onClick={onClick}>
      <TileContent item={item} width={box.w} />
    </button>
    {kind === 'picture' && item.title && <span className={styles.caption} aria-hidden="true">{item.title}</span>}
    {item.ai === 'pending' && <span className={styles.status}>Reading</span>}
    {item.ai === 'failed' && <button type="button" className={styles.status} data-tone="failed" title={item.aiError} onClick={() => actions.retry(item)}>
      <Icon icon={Alert02Icon} size={14} />Try again
    </button>}
    <span className={styles.quick}>
      <button type="button" className={styles.quickButton} aria-label="Add to board" title="Add to board" onClick={event => actions.addToBoard([item], event.currentTarget)}><Icon icon={FolderAddIcon} /></button>
      <button type="button" className={styles.quickButton} data-check aria-label={selected ? 'Deselect' : 'Select'} title={selected ? 'Deselect' : 'Select'} aria-pressed={selected} onClick={() => selection.toggle(item.id)}><Icon icon={Tick02Icon} /></button>
    </span>
  </div>
})
