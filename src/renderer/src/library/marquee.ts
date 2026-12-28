import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Item } from '@shared/types'
import { selection } from '@/app/selection'
import type { Box } from './layout'

const STARTS_AFTER_PX = 4
const EDGE_PX = 48
const FASTEST_SCROLL_PX = 22

export function boxBetween(from: { x: number; y: number }, to: { x: number; y: number }): Box {
  return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) }
}

export function touched(boxes: Box[], area: Box): number[] {
  return boxes.flatMap((box, index) => box.x < area.x + area.w && box.x + box.w > area.x && box.y < area.y + area.h && box.y + box.h > area.y ? [index] : [])
}

export function scrollStep(at: number, top: number, bottom: number): number {
  const past = at < top + EDGE_PX ? at - top - EDGE_PX : at > bottom - EDGE_PX ? at - bottom + EDGE_PX : 0
  return Math.round(Math.max(-1, Math.min(1, past / EDGE_PX)) * FASTEST_SCROLL_PX)
}

function mayStart(event: PointerEvent, viewport: HTMLElement): boolean {
  const target = event.target as HTMLElement
  if (event.button !== 0 || event.pointerType === 'touch' || !viewport.contains(target)) return false
  if (target.closest('[data-index]')) return event.shiftKey
  return !target.closest('button, a, input, textarea, [contenteditable], [role="button"], [data-no-marquee]')
}

export function useMarquee(enabled: boolean, viewport: HTMLElement | null, grid: RefObject<HTMLElement | null>, items: Item[], boxes: Box[]): Box | null {
  const [area, setArea] = useState<Box | null>(null)
  const latest = useRef({ items, boxes })
  latest.current = { items, boxes }

  useEffect(() => {
    if (!enabled || !viewport) return
    let finish: (() => void) | null = null

    const onPointerDown = (down: PointerEvent) => {
      if (finish || !mayStart(down, viewport)) return
      const isAdding = down.shiftKey || down.metaKey || down.ctrlKey
      const base = isAdding ? selection.ids() : []
      const pointer = { x: down.clientX, y: down.clientY }
      let start: { x: number; y: number } | null = null
      let frame = 0

      const inGrid = () => {
        const { left, top } = grid.current!.getBoundingClientRect()
        return { x: pointer.x - left, y: pointer.y - top }
      }
      const pressed = inGrid()
      const update = () => {
        if (!start || !grid.current) return
        const next = boxBetween(start, inGrid())
        setArea(next)
        selection.set([...base, ...touched(latest.current.boxes, next).map(index => latest.current.items[index].id)])
      }
      const scroll = () => {
        const { top, bottom } = viewport.getBoundingClientRect()
        const step = scrollStep(pointer.y, top, bottom)
        if (step) viewport.scrollTop += step
        if (step) update()
        frame = requestAnimationFrame(scroll)
      }
      const onMove = (move: PointerEvent) => {
        pointer.x = move.clientX
        pointer.y = move.clientY
        if (!start) {
          if (Math.hypot(pointer.x - down.clientX, pointer.y - down.clientY) < STARTS_AFTER_PX) return
          start = pressed
          viewport.setPointerCapture(down.pointerId)
          frame = requestAnimationFrame(scroll)
        }
        update()
      }
      const onUp = (up: PointerEvent) => {
        if (up.type === 'pointerup' && !start && !isAdding) selection.clear()
        finish?.()
      }
      finish = () => {
        finish = null
        cancelAnimationFrame(frame)
        setArea(null)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    }

    viewport.addEventListener('pointerdown', onPointerDown)
    return () => {
      viewport.removeEventListener('pointerdown', onPointerDown)
      finish?.()
    }
  }, [enabled, viewport, grid])

  return area
}
