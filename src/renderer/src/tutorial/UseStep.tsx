import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeft01Icon, FolderAddIcon, SentIcon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { boxBetween, touched } from '@/library/marquee'
import type { Box } from '@/library/layout'
import bar from '@/library/SelectionBar.module.css'
import { PICTURES } from './practice'
import { Step } from './Step'
import styles from './Tutorial.module.css'

type Shows = 'pictures' | 'board' | 'agent'

const STARTS_AFTER_PX = 4
const BOARD_SPOTS = [[8, 12, -3], [62, 10, 2], [35, 44, -2], [5, 58, 3], [67, 56, -1], [35, 3, 2]] as const

interface Drag {
  frame: DOMRect
  boxes: Box[]
  from: { x: number; y: number }
  kept: number[]
  onTile: number
  keepsOthers: boolean
  hasMoved: boolean
}

function usePicking() {
  const [picked, setPicked] = useState<number[]>([])
  const [area, setArea] = useState<Box | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  const toggle = (index: number) => setPicked(now => now.includes(index) ? now.filter(other => other !== index) : [...now, index])

  function onPointerDown(down: ReactPointerEvent<HTMLDivElement>) {
    const node = grid.current
    const target = down.target as Element
    const tiles = node ? [...node.querySelectorAll('[data-tile]')] : []
    const onTile = tiles.indexOf(target.closest('[data-tile]')!)
    if (!node || down.button !== 0 || target.closest('[role="toolbar"]') || (onTile >= 0 && !down.shiftKey)) return
    const frame = node.getBoundingClientRect()
    const boxes = tiles.map(tile => {
      const { left, top, width, height } = tile.getBoundingClientRect()
      return { x: left - frame.left, y: top - frame.top, w: width, h: height }
    })
    node.setPointerCapture(down.pointerId)
    drag.current = { frame, boxes, onTile, from: { x: down.clientX - frame.left, y: down.clientY - frame.top }, kept: down.shiftKey ? picked : [], keepsOthers: down.shiftKey, hasMoved: false }
  }

  function onPointerMove(move: ReactPointerEvent<HTMLDivElement>) {
    const now = drag.current
    if (!now) return
    const to = { x: move.clientX - now.frame.left, y: move.clientY - now.frame.top }
    if (!now.hasMoved && Math.hypot(to.x - now.from.x, to.y - now.from.y) < STARTS_AFTER_PX) return
    now.hasMoved = true
    const next = boxBetween(now.from, to)
    setArea(next)
    setPicked([...new Set([...now.kept, ...touched(now.boxes, next)])])
  }

  function onPointerUp() {
    const now = drag.current
    if (!now) return
    drag.current = null
    setArea(null)
    if (now.hasMoved) return
    if (now.onTile >= 0) toggle(now.onTile)
    else if (!now.keepsOthers) setPicked([])
  }

  return { picked, area, grid, toggle, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } }
}

export function UseStep({ onNext }: { onNext(): void }) {
  const picking = usePicking()
  const [shows, setShows] = useState<Shows>('pictures')
  const { picked } = picking
  const count = picked.length
  const things = count === 1 ? 'something I saved' : `${count} things I saved`
  const back = <Button variant="ghost" size="sm" className={styles.return} onClick={() => setShows('pictures')}><Icon icon={ArrowLeft01Icon} />Pictures</Button>

  return <Step title="Select, then use" stageLabel="Practice pictures"
    actions={<Button onClick={onNext}>Next</Button>}
    stage={<>
      {shows === 'pictures' && <div className={styles.picking} ref={picking.grid} {...picking.handlers}>
        <div className={styles.tiles} role="group" aria-label="Practice pictures">
          {PICTURES.map((picture, index) => <button key={picture.name} type="button" className={styles.tile} data-tile data-selected={picked.includes(index) || undefined}
            aria-label={picture.name} aria-pressed={picked.includes(index)} onClick={() => picking.toggle(index)}>
            <img src={picture.src} alt="" draggable={false} />
            <span className={styles.check} aria-hidden="true"><Icon icon={Tick02Icon} size={14} /></span>
          </button>)}
        </div>
        {picking.area && <div className={styles.marquee} style={{ transform: `translate(${picking.area.x}px, ${picking.area.y}px)`, width: picking.area.w, height: picking.area.h }} />}
        {count > 0 && <div className={bar.bar} role="toolbar" aria-label="Selected pictures">
          <span className={bar.count}>{count} selected</span>
          <Tooltip content="Add to board"><Button variant="ghost" size="sm" iconOnly aria-label="Add to board" onClick={() => setShows('board')}><Icon icon={FolderAddIcon} /></Button></Tooltip>
          <Tooltip content="Send to agent"><Button variant="ghost" size="sm" iconOnly aria-label="Send to agent" onClick={() => setShows('agent')}><Icon icon={SentIcon} /></Button></Tooltip>
        </div>}
      </div>}
      {shows === 'board' && <div className={styles.outcome}>
        {back}
        <div className={styles.board} aria-hidden="true">
          {picked.map((index, place) => <img key={index} src={PICTURES[index].src} alt="" draggable={false}
            style={{ left: `${BOARD_SPOTS[place][0]}%`, top: `${BOARD_SPOTS[place][1]}%`, rotate: `${BOARD_SPOTS[place][2]}deg` }} />)}
        </div>
        <p role="status">On a board you move saves around by hand and export the board as a picture.</p>
      </div>}
      {shows === 'agent' && <div className={styles.outcome}>
        {back}
        <div className={styles.prompt} aria-hidden="true">
          <p>Look at {things} in Crumbs. Read crumbs.md first, then the files next to it.<span className={styles.caret} /></p>
          <span className={styles.send}><Icon icon={SentIcon} /></span>
        </div>
        <p role="status">Send to agent opens Claude, Claude Code in the terminal, Codex or Antigravity with your saves and this prompt. It is written but not sent, so you can add what you want.</p>
      </div>}
    </>}>
    <p>Drag from the empty space across the pictures to select several. Shift-click picks them one at a time.</p>
    <p className={styles.aside}>Then press <span className={styles.inlineIcon}><Icon icon={FolderAddIcon} /></span> Add to board or <span className={styles.inlineIcon}><Icon icon={SentIcon} /></span> Send to agent. These are practice pictures, so nothing is added or sent.</p>
  </Step>
}
