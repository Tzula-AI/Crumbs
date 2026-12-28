import { useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import styles from './FullView.module.css'

const DRAG_STARTS_PX = 4
const KEY_PAN_PX = 120

interface Size { width: number; height: number }
interface FullViewProps { image: string; title: string; onClose(): void; onStep(by: 1 | -1): void }

export function FullView({ image, title, onClose, onStep }: FullViewProps) {
  const area = useRef<HTMLDivElement>(null)
  const press = useRef<{ x: number; y: number; left: number; top: number; hasMoved: boolean } | null>(null)
  const [natural, setNatural] = useState<Size | null>(null)
  const [room, setRoom] = useState<Size>({ width: innerWidth, height: innerHeight })
  const [focus, setFocus] = useState<{ x: number; y: number; atX: number; atY: number } | null>(null)
  const actual = natural && { width: natural.width / devicePixelRatio, height: natural.height / devicePixelRatio }
  const fit = actual ? Math.min(1, room.width / actual.width, room.height / actual.height) : 1
  const canGrow = fit < 0.995
  const isActual = canGrow && focus !== null

  useLayoutEffect(() => {
    const node = area.current
    if (!node) return
    const measure = () => setRoom({ width: node.offsetWidth, height: node.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => { setNatural(null); setFocus(null) }, [image])
  useLayoutEffect(() => {
    const node = area.current
    if (!node || !focus || !isActual) return
    node.scrollTo(focus.x * node.scrollWidth - focus.atX, focus.y * node.scrollHeight - focus.atY)
  }, [focus, isActual])

  function growAt(clientX: number, clientY: number, picture: DOMRect) {
    const node = area.current!.getBoundingClientRect()
    setFocus({ x: (clientX - picture.left) / picture.width, y: (clientY - picture.top) / picture.height, atX: clientX - node.left, atY: clientY - node.top })
  }

  function onPointerDown(event: PointerEvent<HTMLImageElement>) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    press.current = { x: event.clientX, y: event.clientY, left: area.current!.scrollLeft, top: area.current!.scrollTop, hasMoved: false }
  }

  function onPointerMove(event: PointerEvent<HTMLImageElement>) {
    const from = press.current
    if (!from) return
    const dx = event.clientX - from.x, dy = event.clientY - from.y
    from.hasMoved ||= Math.hypot(dx, dy) > DRAG_STARTS_PX
    if (from.hasMoved && isActual) area.current!.scrollTo(from.left - dx, from.top - dy)
  }

  function onPointerUp(event: PointerEvent<HTMLImageElement>) {
    const from = press.current
    press.current = null
    if (!from || from.hasMoved || !canGrow) return
    if (isActual) setFocus(null)
    else growAt(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
  }

  function toggle() {
    const picture = area.current?.querySelector('img')?.getBoundingClientRect()
    if (isActual) setFocus(null)
    else if (picture) growAt(picture.left + picture.width / 2, picture.top + picture.height / 2, picture)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const across = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const down = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (isActual && (across || down)) area.current!.scrollBy({ left: across * KEY_PAN_PX, top: down * KEY_PAN_PX })
    else if (across) onStep(across)
    else if (event.key === 'f') onClose()
    else if (event.key === 'z' && canGrow) toggle()
    else return
    event.preventDefault()
  }

  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) onClose() }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Content className={styles.view} aria-describedby={undefined} onKeyDown={onKeyDown}>
        <DialogPrimitive.Title className="sr-only">{title || 'Full size'}</DialogPrimitive.Title>
        <div ref={area} className={styles.area} data-actual={isActual || undefined} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
          <img src={image} alt={title} draggable={false} data-grows={canGrow || undefined} style={actual ? { width: actual.width * (isActual ? 1 : fit), height: actual.height * (isActual ? 1 : fit) } : { visibility: 'hidden' }}
            onLoad={event => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { press.current = null }} />
        </div>
        <div className={styles.bar} data-glass="dark" data-no-drag>
          {natural && <span>{natural.width} × {natural.height}</span>}
          {canGrow && <button type="button" onClick={toggle}>{isActual ? 'Fit to window' : 'Actual size'}</button>}
          <DialogPrimitive.Close className={styles.close} aria-label="Close"><Icon icon={Cancel01Icon} size={16} /></DialogPrimitive.Close>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
}
