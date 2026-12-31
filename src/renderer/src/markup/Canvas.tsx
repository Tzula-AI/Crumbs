import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, RefObject } from 'react'
import type { Point, Size } from '@shared/capture'
import { mostPoints, mostWritten, type Mark, type MarkColor } from '@shared/marks'
import { Chosen, Marks } from './Marks'
import { drawnMark, fontOf, inkOf, isTooSmall, LINE_HEIGHT, moved, onInk, resized, type DrawnKind, type HandleName, type MarkStyle } from './shapes'
import type { Tool } from './tools'
import type { useCamera } from './useCamera'
import { roomForText, withWords } from './words'
import styles from './MarkupView.module.css'

type TextMark = Extract<Mark, { kind: 'text' }>
type Gesture =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'draw'; tool: DrawnKind; id: string; trail: Point[] }
  | { kind: 'place'; tool: 'text' | 'comment'; at: Point }
  | { kind: 'move'; mark: Mark; at: Point; wasSelected: boolean; hasMoved: boolean }
  | { kind: 'resize'; mark: Mark; handle: HandleName }

const MOVE_STARTS_PX = 3

interface CanvasProps {
  stage: RefObject<HTMLDivElement | null>
  image: string
  size: Size
  marks: readonly Mark[]
  tool: Tool
  color: MarkColor
  style: MarkStyle
  selectedId: string
  typingId: string
  camera: ReturnType<typeof useCamera>
  isPanning: boolean
  stopGesture: RefObject<() => boolean>
  onSelect(id: string): void
  onAdd(mark: Mark): void
  onReplace(mark: Mark): void
  onEdit(mark: Mark): void
  onWrite(mark: TextMark): void
  onWritten(id: string): void
}

export function Canvas({ stage, image, size, marks, tool, color, style, selectedId, typingId, camera: { camera, move }, isPanning, stopGesture, onSelect, onAdd, onReplace, onEdit, onWrite, onWritten }: CanvasProps) {
  const gesture = useRef<Gesture | null>(null)
  const [draft, setDraft] = useState<Mark | null>(null)
  const shown = !draft ? marks : marks.some(({ id }) => id === draft.id) ? marks.map(mark => mark.id === draft.id ? draft : mark) : [...marks, draft]
  const selected = shown.find(({ id }) => id === selectedId && id !== typingId)
  const typing = marks.find((mark): mark is TextMark => mark.id === typingId && mark.kind === 'text')
  const isReachable = (mark: Mark) => tool === 'select' || (tool === mark.kind && (tool === 'text' || tool === 'comment'))

  useEffect(() => {
    stopGesture.current = () => {
      const wasActive = gesture.current !== null
      gesture.current = null
      setDraft(null)
      return wasActive
    }
  }, [stopGesture])

  const toPicture = (event: { clientX: number; clientY: number }): Point => {
    const { left, top } = stage.current!.getBoundingClientRect()
    return { x: (event.clientX - left - camera.x) / camera.z, y: (event.clientY - top - camera.y) / camera.z }
  }

  function begin(event: ReactPointerEvent): Gesture | null {
    const target = event.target as Element
    if (event.button === 1 || isPanning) return { kind: 'pan', x: event.clientX, y: event.clientY }
    if (event.button !== 0 || typingId) return null
    const at = toPicture(event)
    const handle = target.closest<SVGElement>('[data-handle]')?.dataset.handle as HandleName | undefined
    if (handle && selected) return { kind: 'resize', mark: selected, handle }
    const pressed = marks.find(({ id }) => id === target.closest<SVGElement>('[data-mark]')?.dataset.mark)
    if (pressed) return { kind: 'move', mark: pressed, at, wasSelected: pressed.id === selectedId, hasMoved: false }
    if (tool === 'select') return null
    if (tool === 'text' || tool === 'comment') return { kind: 'place', tool, at }
    return { kind: 'draw', tool, id: crypto.randomUUID(), trail: [at] }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as Element).closest('textarea')) return
    gesture.current = begin(event)
    const active = gesture.current
    if (active) event.currentTarget.setPointerCapture(event.pointerId)
    if (active?.kind !== 'pan' && active?.kind !== 'resize') onSelect(active?.kind === 'move' ? active.mark.id : '')
  }

  function drafted(active: Gesture, event: ReactPointerEvent): Mark | null {
    const at = toPicture(event)
    switch (active.kind) {
      case 'draw': {
        const last = active.trail[active.trail.length - 1]
        const isFarEnough = Math.hypot(at.x - last.x, at.y - last.y) >= style.line / 3
        if (active.tool !== 'pen') active.trail = [active.trail[0], at]
        else if (isFarEnough && active.trail.length < mostPoints) active.trail.push(at)
        return drawnMark(active.tool, active.id, color, active.trail, event.shiftKey, style, size)
      }
      case 'move':
        active.hasMoved ||= Math.hypot(at.x - active.at.x, at.y - active.at.y) * camera.z > MOVE_STARTS_PX
        return active.hasMoved ? moved(active.mark, at.x - active.at.x, at.y - active.at.y, size) : null
      case 'resize': return resized(active.mark, active.handle, at, event.shiftKey, size)
      default: return null
    }
  }

  function onPointerMove(event: ReactPointerEvent) {
    const active = gesture.current
    if (!active) return
    if (active.kind !== 'pan') return setDraft(drafted(active, event))
    const [dx, dy] = [event.clientX - active.x, event.clientY - active.y]
    Object.assign(active, { x: event.clientX, y: event.clientY })
    move(before => ({ ...before, x: before.x + dx, y: before.y + dy }))
  }

  function onPointerUp(event: ReactPointerEvent) {
    const active = gesture.current
    if (!active) return
    const mark = drafted(active, event)
    stopGesture.current()
    if (active.kind === 'draw' && mark && !isTooSmall(mark, style)) onAdd(mark)
    if (active.kind === 'place') onAdd(placed(active.tool, active.at))
    if (active.kind === 'resize' && mark) onReplace(mark)
    if (active.kind !== 'move') return
    if (mark) onReplace(mark)
    else if (active.mark.kind === 'comment' || active.wasSelected || tool === 'text') onEdit(active.mark)
  }

  function placed(kind: 'text' | 'comment', at: Point): Mark {
    const id = crypto.randomUUID()
    if (kind === 'comment') return moved({ id, color, kind, at: { x: 0, y: 0 }, text: '', size: style.pin }, Math.max(style.pin, Math.min(size.width - style.pin, at.x)), Math.max(style.pin, Math.min(size.height - style.pin, at.y)), size)
    const start = { x: Math.max(0, Math.min(at.x, size.width - style.text * 3)), y: Math.max(0, Math.min(at.y - style.text * 0.6, size.height - style.text * LINE_HEIGHT)) }
    return withWords({ id, color, kind, at: start, text: '', size: style.text, lines: [], width: 0 }, '', size)
  }

  const place: CSSProperties = { width: size.width * camera.z, height: size.height * camera.z, transform: `translate(${camera.x}px, ${camera.y}px)` }
  const viewBox = `0 0 ${size.width} ${size.height}`
  return <div ref={stage} className={styles.stage} data-tool={tool} data-pan={isPanning || undefined} tabIndex={-1} role="application" aria-label="Picture"
    onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => stopGesture.current()} onContextMenu={event => event.preventDefault()}>
    <div className={styles.picture} style={place}>
      <img src={image} alt="" draggable={false} />
      <svg viewBox={viewBox}>
        <Marks marks={shown} selectedId={selectedId} typingId={typingId} zoom={camera.z} isReachable={isReachable} onFocus={onSelect} />
      </svg>
      <svg viewBox={viewBox} className={styles.over}>{selected && <Chosen mark={selected} zoom={camera.z} />}</svg>
      {typing && <Writing key={typing.id} mark={typing} zoom={camera.z} picture={size} onWrite={onWrite} onWritten={onWritten} />}
    </div>
  </div>
}

function Writing({ mark, zoom, picture, onWrite, onWritten }: { mark: TextMark; zoom: number; picture: Size; onWrite(mark: TextMark): void; onWritten(id: string): void }) {
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    field.current!.focus({ preventScroll: true })
    field.current!.setSelectionRange(mark.text.length, mark.text.length)
  }, [])
  return <textarea ref={field} className={styles.writing} aria-label="Text" value={mark.text} maxLength={mostWritten} rows={1}
    style={{
      left: mark.at.x * zoom, top: mark.at.y * zoom, width: roomForText(mark, picture) * zoom, height: Math.max(1, mark.lines.length) * mark.size * LINE_HEIGHT * zoom,
      font: fontOf(mark.size * zoom), lineHeight: LINE_HEIGHT, color: inkOf[mark.color], WebkitTextStroke: `${mark.size * 0.16 * zoom}px ${onInk[mark.color]}`
    }}
    onChange={event => onWrite(withWords(mark, event.target.value, picture))} onBlur={() => onWritten(mark.id)} />
}
