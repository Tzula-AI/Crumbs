import type { Mark } from '@shared/marks'
import { boundsOf, fontOf, handlesOf, inPaintOrder, inkOf, numbersOf, shapesOf, type Shape } from './shapes'
import { colorNames, tools } from './tools'
import styles from './MarkupView.module.css'

const REACH_PX = 16
const HANDLE_PX = 6

function Drawn({ shape }: { shape: Shape }) {
  if ('path' in shape) return <path d={shape.path} fill={shape.fill ?? 'none'} stroke={shape.stroke} strokeWidth={shape.line} opacity={shape.opacity} strokeLinecap="round" strokeLinejoin="round" />
  return <text x={shape.x} y={shape.y} fill={shape.fill} stroke={shape.halo} strokeWidth={shape.halo && shape.size * 0.16} textAnchor={shape.isCentered ? 'middle' : 'start'}
    className={styles.words} style={{ font: fontOf(shape.size) }}>{shape.words}</text>
}

function Reach({ mark, zoom }: { mark: Mark; zoom: number }) {
  if (mark.kind === 'comment' || mark.kind === 'text' || mark.kind === 'highlight' || mark.kind === 'hide') {
    const { x, y, width, height } = boundsOf(mark)
    const around = mark.kind === 'comment' ? Math.max(mark.size, REACH_PX / 2 / zoom) : 0
    return <rect className={styles.reach} data-filled="" x={x - around} y={y - around} width={width + around * 2} height={height + around * 2} />
  }
  const [shape] = shapesOf(mark)
  return 'path' in shape ? <path className={styles.reach} d={shape.path} strokeWidth={Math.max(mark.line, REACH_PX / zoom)} strokeLinecap="round" /> : null
}

function labelOf(mark: Mark, number: number | undefined): string {
  if (mark.kind === 'comment') return `Comment ${number}${mark.text && `: ${mark.text}`}`
  if (mark.kind === 'text') return `Text: ${mark.text}`
  if (mark.kind === 'hide') return 'Hidden part'
  return `${tools.find(({ tool }) => tool === mark.kind)!.label}, ${colorNames[mark.color].toLowerCase()}`
}

interface MarksProps {
  marks: readonly Mark[]
  selectedId: string
  typingId: string
  zoom: number
  isReachable(mark: Mark): boolean
  onFocus(id: string): void
}

export function Marks({ marks, selectedId, typingId, zoom, isReachable, onFocus }: MarksProps) {
  const numbers = numbersOf(marks)
  return <>
    {inPaintOrder(marks).map(mark => <g key={mark.id} data-mark={mark.id} data-kind={mark.kind} data-reachable={isReachable(mark) || undefined} role="button" tabIndex={0} aria-pressed={mark.id === selectedId}
      aria-label={labelOf(mark, numbers.get(mark.id))} onFocus={() => onFocus(mark.id)}>
      {mark.id !== typingId && shapesOf(mark, numbers.get(mark.id)).map((shape, index) => <Drawn key={index} shape={shape} />)}
      <Reach mark={mark} zoom={zoom} />
    </g>)}
  </>
}

export function Chosen({ mark, zoom }: { mark: Mark; zoom: number }) {
  const { x, y, width, height } = boundsOf(mark)
  const gap = 3 / zoom
  return <g className={styles.chosen}>
    {mark.kind === 'text' && <rect x={x - gap} y={y - gap} width={width + gap * 2} height={height + gap * 2} rx={gap} strokeWidth={1.5 / zoom} />}
    {mark.kind === 'comment' && <circle cx={x} cy={y} r={mark.size + gap} stroke={inkOf[mark.color]} strokeWidth={2 / zoom} />}
    {handlesOf(mark).map(handle => <g key={handle.name} data-handle={handle.name}>
      <circle className={styles.reach} data-filled="" cx={handle.x} cy={handle.y} r={REACH_PX * 0.75 / zoom} />
      <circle className={styles.ring} cx={handle.x} cy={handle.y} r={HANDLE_PX / zoom} strokeWidth={4 / zoom} />
      <circle className={styles.handle} cx={handle.x} cy={handle.y} r={HANDLE_PX / zoom} strokeWidth={1.5 / zoom} />
    </g>)}
  </g>
}
