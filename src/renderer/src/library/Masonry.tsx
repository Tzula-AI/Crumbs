import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { Item } from '@shared/types'
import { selection } from '@/app/selection'
import { GAP, columnWidth, hasOwnTitle, layoutMasonry, pageTitlesNotOwn } from './layout'
import type { Reserved } from './layout'
import { useMarquee } from './marquee'
import { Tile } from './Tile'
import styles from './Masonry.module.css'

const BUCKET = 240
const OVERSCAN = 720

interface MasonryProps {
  items: Item[]
  viewport: HTMLElement | null
  label: string
  onEndReached?(): void
  onRemove?(ids: string[]): void
  dragSelects?: boolean
  reserved?: Reserved
  slot?: ReactNode
}

export function Masonry({ items, viewport, label, onEndReached, onRemove, dragSelects = false, reserved, slot }: MasonryProps) {
  const grid = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [view, setView] = useState({ bucket: 0, height: 900 })
  const pendingFocus = useRef<number | null>(null)

  useLayoutEffect(() => {
    const node = grid.current
    if (!node) return
    setWidth(node.clientWidth)
    const observer = new ResizeObserver(() => setWidth(node.clientWidth))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const layout = useMemo(() => layoutMasonry(items, width, reserved), [items, width, reserved])
  const pageTitles = useMemo(() => pageTitlesNotOwn(items), [items])
  const marquee = useMarquee(dragSelects, viewport, grid, items, layout.boxes)
  const slotColumns = reserved ? Math.min(reserved.columns, layout.columns) : 0

  const measure = useCallback(() => {
    const node = grid.current
    if (!node || !viewport) return
    const top = viewport.getBoundingClientRect().top - node.getBoundingClientRect().top
    const bucket = Math.floor(top / BUCKET)
    const height = viewport.clientHeight
    setView(previous => previous.bucket === bucket && previous.height === height ? previous : { bucket, height })
  }, [viewport])

  useEffect(() => {
    if (!viewport) return
    let frame = 0
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure() }) }
    measure()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(onScroll)
    observer.observe(viewport)
    return () => { viewport.removeEventListener('scroll', onScroll); observer.disconnect(); cancelAnimationFrame(frame) }
  }, [viewport, measure])

  const from = view.bucket * BUCKET - OVERSCAN
  const to = (view.bucket + 1) * BUCKET + view.height + OVERSCAN
  const visible = useMemo(() => {
    const found: number[] = []
    for (let i = 0; i < layout.boxes.length; i++) {
      const box = layout.boxes[i]
      if (box.y + box.h >= from && box.y <= to) found.push(i)
    }
    return found
  }, [layout, from, to])

  useEffect(() => {
    if (onEndReached && width > 0 && to >= layout.height - 200) onEndReached()
  }, [onEndReached, to, layout.height, width])

  useEffect(() => {
    if (pendingFocus.current === null) return
    const target = grid.current?.querySelector<HTMLElement>(`[data-index="${pendingFocus.current}"] button`)
    if (target) { target.focus({ preventScroll: true }); pendingFocus.current = null }
  })

  function moveFocus(index: number) {
    const box = layout.boxes[index]
    const node = grid.current
    if (!box || !node || !viewport) return
    const offset = node.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
    if (offset + box.y < viewport.scrollTop + 8) viewport.scrollTop = offset + box.y - 24
    else if (offset + box.y + box.h > viewport.scrollTop + viewport.clientHeight - 8) viewport.scrollTop = offset + box.y + box.h - viewport.clientHeight + 24
    pendingFocus.current = index
    const target = node.querySelector<HTMLElement>(`[data-index="${index}"] button`)
    if (target) { target.focus({ preventScroll: true }); pendingFocus.current = null }
    else measure()
  }

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-index]')
    if (!tile || !event.shiftKey) return
    event.stopPropagation()
    selection.extendTo(tile.dataset.id!, items.map(item => item.id))
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-index]')
    if (!tile || event.metaKey || event.ctrlKey || event.altKey) return
    const index = Number(tile.dataset.index)
    const here = layout.boxes[index]
    if (!here) return
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      moveFocus(Math.min(items.length - 1, Math.max(0, index + (event.key === 'ArrowRight' ? 1 : -1))))
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const down = event.key === 'ArrowDown'
      let best = -1
      for (let i = 0; i < layout.boxes.length; i++) {
        const box = layout.boxes[i]
        if (box.x !== here.x || (down ? box.y <= here.y : box.y >= here.y)) continue
        if (best < 0 || (down ? box.y < layout.boxes[best].y : box.y > layout.boxes[best].y)) best = i
      }
      if (best >= 0) moveFocus(best)
    } else if (event.key === 'x') {
      selection.toggle(items[index].id)
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && onRemove) {
      event.preventDefault()
      onRemove(selection.has(items[index].id) ? selection.ids() : [items[index].id])
      moveFocus(Math.min(items.length - 2, index))
    }
  }

  return <div ref={grid} className={styles.grid} role="group" aria-label={label} style={{ height: Math.max(layout.height, reserved?.height ?? 0) }} onKeyDown={onKeyDown} onClickCapture={onClickCapture}>
    {width > 0 && reserved && <div className={styles.slot} style={{ width: slotColumns * columnWidth(width, layout.columns) + (slotColumns - 1) * GAP, height: reserved.height }}>{slot}</div>}
    {width > 0 && visible.map(index => <Tile key={items[index].id} item={items[index]} box={layout.boxes[index]} index={index} named={hasOwnTitle(items[index], pageTitles)} />)}
    {marquee && <div className={styles.marquee} style={{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: marquee.w, height: marquee.h }} />}
  </div>
}

export function MasonrySkeleton() {
  return <div className={styles.skeleton} role="status" aria-label="Loading your library">
    {[220, 300, 180, 260, 200, 320, 240, 190, 280, 210].map((height, index) => <span key={index} style={{ height }} />)}
  </div>
}
