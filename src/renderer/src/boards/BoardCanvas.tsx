import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { BoardDetail, Item, Placement } from '@shared/types'
import { Add01Icon, MinusSignIcon, MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { DelayedSave } from '@/app/unsaved'
import { InlineEdit } from '@/components/arc/inline-edit/inline-edit'
import { TakenOff } from '@/item/TakenWords'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { AddButton } from '@/app/AddButton'
import { problemText, useAgentPicker } from '@/app/actions'
import { itemSequence, morph } from '@/app/morph'
import { navigate, placeRoute } from '@/app/route'
import selectionStyles from '@/library/SelectionBar.module.css'
import { isEditable, overlayOpen } from '@/ui/keys'
import { useMenu } from '@/ui/menu'
import { AddFromLibrary } from './AddFromLibrary'
import { useDeleteBoard } from './boardActions'
import { drawBoard } from './export'
import { boundsOf, defaultSize, fitCamera, intersects, nearestInView, placeBeside, snapMove, tidy, zoomAt } from './geometry'
import { Piece } from './Piece'
import type { Camera, Rect } from './geometry'
import { askAbout } from '@/chat/ask'
import styles from './BoardCanvas.module.css'

type Corner = 'nw' | 'ne' | 'sw' | 'se'
type Gesture =
  | { kind: 'pan'; x: number; y: number; camera: Camera }
  | { kind: 'move'; x: number; y: number; before: Placement[]; moved: boolean }
  | { kind: 'resize'; x: number; y: number; before: Placement[]; id: string; corner: Corner }
  | { kind: 'marquee'; x: number; y: number; base: Set<string> }

const SNAP_PX = 6
const MIN_SIDE = 48

const MAX_PLAYING = 12

export function BoardCanvas({ boardId }: { boardId: string }) {
  const { toast } = useToastStack()
  const showMenu = useMenu()
  const pickAgent = useAgentPicker()
  const deleteBoard = useDeleteBoard()
  const surface = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const camera = useRef<Camera>({ x: 0, y: 0, z: 1 })
  const gesture = useRef<Gesture | null>(null)
  const items = useRef(new Map<string, Item>())
  const undo = useRef<Placement[][]>([])
  const redo = useRef<Placement[][]>([])
  const adding = useRef(new Set<string>())
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [layoutSave] = useState(() => new DelayedSave(400))
  const spaceHeld = useRef(false)
  const fitted = useRef(false)
  const hasArrivals = useRef(false)
  const lastPress = useRef({ id: '', at: 0 })

  const [name, setName] = useState('')
  const [loaded, setLoaded] = useState<'loading' | 'ready' | 'missing'>('loading')
  const [placements, setPlacements] = useState<Placement[]>([])
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  const [zoom, setZoom] = useState(1)
  const [tidying, setTidying] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [live, setLive] = useState<ReadonlySet<string>>(new Set())
  const liveFrame = useRef(0)

  const latest = useRef({ placements, selected })
  latest.current = { placements, selected }

  const chooseLive = useCallback(() => {
    if (liveFrame.current) return
    liveFrame.current = requestAnimationFrame(() => {
      liveFrame.current = 0
      const node = surface.current
      if (!node) return
      const videos = latest.current.placements.filter(p => items.current.get(p.itemId)?.type === 'video')
      const next = new Set(nearestInView(videos, camera.current, node.clientWidth, node.clientHeight, MAX_PLAYING).map(p => p.itemId))
      setLive(previous => previous.size === next.size && [...next].every(id => previous.has(id)) ? previous : next)
    })
  }, [])

  useEffect(() => () => cancelAnimationFrame(liveFrame.current), [])

  const applyCamera = useCallback((next: Camera, animated = false) => {
    camera.current = next
    const node = world.current
    if (!node) return
    if (animated) node.dataset.gliding = ''
    else delete node.dataset.gliding
    node.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.z})`
    surface.current?.style.setProperty('--inv', String(1 / next.z))
    setZoom(next.z)
    chooseLive()
  }, [chooseLive])

  const fit = useCallback((animated = false) => {
    const node = surface.current
    if (node) applyCamera(fitCamera(latest.current.placements, node.clientWidth, node.clientHeight), animated)
  }, [applyCamera])

  const merge = useCallback((detail: BoardDetail) => {
    if (fitted.current && detail.items.some(item => !items.current.has(item.id))) hasArrivals.current = true
    for (const item of detail.items) items.current.set(item.id, item)
    const present = new Set(detail.items.map(item => item.id))
    setName(detail.name)
    setPlacements(local => {
      const known = new Set(local.map(p => p.itemId))
      const kept = local.filter(p => present.has(p.itemId) || adding.current.has(p.itemId))
      const arrived = detail.placements.filter(p => !known.has(p.itemId))
      const unplaced = detail.items.filter(item => !known.has(item.id) && !arrived.some(p => p.itemId === item.id))
        .map((item, index) => ({ itemId: item.id, x: index * 40, y: index * 40, z: 1, ...defaultSize(item) }))
      return kept.length === local.length && !arrived.length && !unplaced.length ? local : [...kept, ...arrived, ...unplaced]
    })
  }, [])

  useEffect(() => {
    let current = true
    const load = () => void window.crumbs.board(boardId).then(detail => {
      if (!current) return
      if (!detail) return setLoaded('missing')
      merge(detail)
      setLoaded('ready')
    })
    load()
    const stop = window.crumbs.onLibraryChange(load)
    return () => { current = false; stop() }
  }, [boardId, merge])

  useLayoutEffect(() => {
    if (loaded !== 'ready' || fitted.current) return
    fitted.current = true
    fit()
  }, [loaded, fit])

  useEffect(() => { itemSequence.set(placements.map(p => p.itemId)); chooseLive() }, [placements, chooseLive])

  useEffect(() => {
    if (hasArrivals.current) fit(true)
    hasArrivals.current = false
  }, [placements, fit])

  const scheduleSave = useCallback(() => {
    layoutSave.later(() => {
      const snapshot = latest.current.placements
      queue.current = queue.current.then(() => window.crumbs.setPlacements(boardId, snapshot)).catch(error => toast({ type: 'error', title: 'Could not save the board', description: problemText(error) }))
      return queue.current
    })
  }, [boardId, layoutSave, toast])

  useEffect(() => () => void layoutSave.now(), [layoutSave])

  const replace = useCallback((next: Placement[]) => {
    const before = latest.current.placements
    const had = new Set(before.map(p => p.itemId)), has = new Set(next.map(p => p.itemId))
    const added = next.filter(p => !had.has(p.itemId)).map(p => p.itemId)
    const removed = before.filter(p => !has.has(p.itemId)).map(p => p.itemId)
    if (added.length) {
      added.forEach(id => adding.current.add(id))
      queue.current = queue.current.then(() => window.crumbs.addToBoard(boardId, added)).finally(() => added.forEach(id => adding.current.delete(id)))
    }
    if (removed.length) queue.current = queue.current.then(() => window.crumbs.removeFromBoard(boardId, removed))
    latest.current.placements = next
    setPlacements(next)
    setSelected(current => new Set([...current].filter(id => has.has(id))))
    scheduleSave()
  }, [boardId, scheduleSave])

  const commit = useCallback((next: Placement[]) => {
    undo.current.push(latest.current.placements)
    redo.current = []
    replace(next)
  }, [replace])

  const stepHistory = useCallback((from: Placement[][], to: Placement[][]) => {
    const target = from.pop()
    if (!target) return
    to.push(latest.current.placements)
    replace(target)
  }, [replace])

  const removeSelected = useCallback(() => {
    const ids = latest.current.selected
    if (ids.size) commit(latest.current.placements.filter(p => !ids.has(p.itemId)))
  }, [commit])

  const bringToFront = useCallback(() => {
    const ids = latest.current.selected
    if (!ids.size) return
    let top = Math.max(0, ...latest.current.placements.map(p => p.z))
    commit(latest.current.placements.map(p => ids.has(p.itemId) ? { ...p, z: ++top } : p))
  }, [commit])

  const toggleFromLibrary = useCallback((item: Item) => {
    const now = latest.current.placements
    if (now.some(p => p.itemId === item.id)) return commit(now.filter(p => p.itemId !== item.id))
    items.current.set(item.id, item)
    commit([...now, placeBeside(now, item.id, defaultSize(item))])
    latest.current.selected = new Set([item.id])
    setSelected(latest.current.selected)
    requestAnimationFrame(() => fit(true))
  }, [commit, fit])

  const tidyUp = useCallback(() => {
    setTidying(true)
    commit(tidy(latest.current.placements))
    requestAnimationFrame(() => fit(true))
    window.setTimeout(() => setTidying(false), 360)
  }, [commit, fit])

  const openItem = useCallback((id: string) => {
    morph.from(id, world.current?.querySelector(`[data-piece="${CSS.escape(id)}"] img`) ?? null)
    navigate({ item: id })
  }, [])

  const select = (ids: ReadonlySet<string>) => {
    latest.current.selected = ids
    setSelected(ids)
  }

  const toWorld = (event: { clientX: number; clientY: number }) => {
    const rect = surface.current!.getBoundingClientRect()
    return { x: (event.clientX - rect.left - camera.current.x) / camera.current.z, y: (event.clientY - rect.top - camera.current.y) / camera.current.z }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (event.button === 2 || target.closest('button')) return
    const piece = target.closest<HTMLElement>('[data-piece]')
    const handle = target.dataset.handle as Corner | undefined
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    const at = toWorld(event)
    const before = latest.current.placements

    if (event.button === 1 || spaceHeld.current) {
      gesture.current = { kind: 'pan', x: event.clientX, y: event.clientY, camera: camera.current }
    } else if (handle && piece) {
      gesture.current = { kind: 'resize', ...at, before, id: piece.dataset.piece!, corner: handle }
    } else if (piece) {
      const id = piece.dataset.piece!
      const current = latest.current.selected
      const again = lastPress.current.id === id && event.timeStamp - lastPress.current.at < 400
      lastPress.current = { id, at: event.timeStamp }
      if (again && !event.shiftKey) {
        event.currentTarget.releasePointerCapture(event.pointerId)
        return openItem(id)
      }
      if (event.shiftKey) {
        const next = new Set(current)
        if (!next.delete(id)) next.add(id)
        select(next)
      } else if (!current.has(id)) select(new Set([id]))
      gesture.current = { kind: 'move', ...at, before, moved: false }
    } else {
      const base = event.shiftKey ? new Set(latest.current.selected) : new Set<string>()
      if (!event.shiftKey) select(base)
      gesture.current = { kind: 'marquee', ...at, base }
    }
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const active = gesture.current
    if (!active) return
    if (active.kind === 'pan') return applyCamera({ ...active.camera, x: active.camera.x + event.clientX - active.x, y: active.camera.y + event.clientY - active.y })
    const at = toWorld(event)
    let dx = at.x - active.x, dy = at.y - active.y

    if (active.kind === 'move') {
      const ids = latest.current.selected
      if (!active.moved && Math.hypot(dx, dy) * camera.current.z < 3) return
      active.moved = true
      const moving = boundsOf(active.before.filter(p => ids.has(p.itemId)))
      if (moving && !(event.metaKey || event.ctrlKey)) {
        const snap = snapMove({ ...moving, x: moving.x + dx, y: moving.y + dy }, active.before.filter(p => !ids.has(p.itemId)), SNAP_PX / camera.current.z)
        dx += snap.dx
        dy += snap.dy
        setGuides({ x: snap.guideX, y: snap.guideY })
      }
      setPlacements(active.before.map(p => ids.has(p.itemId) ? { ...p, x: Math.round(p.x + dx), y: Math.round(p.y + dy) } : p))
    } else if (active.kind === 'resize') {
      const start = active.before.find(p => p.itemId === active.id)!
      const signX = active.corner.endsWith('e') ? 1 : -1, signY = active.corner.startsWith('s') ? 1 : -1
      const scale = Math.max(MIN_SIDE / Math.min(start.w, start.h), (start.w + dx * signX) / start.w, (start.h + dy * signY) / start.h)
      const w = Math.round(start.w * scale), h = Math.round(start.h * scale)
      setPlacements(active.before.map(p => p.itemId === active.id ? { ...p, w, h, x: signX < 0 ? start.x + start.w - w : start.x, y: signY < 0 ? start.y + start.h - h : start.y } : p))
    } else {
      const rect = { x: Math.min(active.x, at.x), y: Math.min(active.y, at.y), w: Math.abs(dx), h: Math.abs(dy) }
      setMarquee(rect)
      select(new Set([...active.base, ...latest.current.placements.filter(p => intersects(p, rect)).map(p => p.itemId)]))
    }
  }

  function onPointerUp() {
    const active = gesture.current
    gesture.current = null
    setMarquee(null)
    setGuides({ x: null, y: null })
    if (!active || active.kind === 'pan' || active.kind === 'marquee') return
    if (latest.current.placements !== active.before) {
      undo.current.push(active.before)
      redo.current = []
      scheduleSave()
    }
  }

  useEffect(() => {
    const node = surface.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = node.getBoundingClientRect()
      if (event.ctrlKey || event.metaKey) applyCamera(zoomAt(camera.current, Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top))
      else applyCamera({ ...camera.current, x: camera.current.x - event.deltaX, y: camera.current.y - event.deltaY })
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [applyCamera])

  const zoomBy = useCallback((factor: number) => {
    const node = surface.current
    if (node) applyCamera(zoomAt(camera.current, factor, node.clientWidth / 2, node.clientHeight / 2), true)
  }, [applyCamera])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditable(event.target) || overlayOpen() || document.querySelector('[role="dialog"]')) return
      const command = event.metaKey || event.ctrlKey
      const ids = latest.current.selected
      if (event.code === 'Space' && !command) {
        if ((event.target as HTMLElement).closest('button')) return
        event.preventDefault()
        spaceHeld.current = true
        surface.current?.setAttribute('data-pan', '')
      } else if (command && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) stepHistory(redo.current, undo.current)
        else stepHistory(undo.current, redo.current)
      } else if (command && (event.key === '=' || event.key === '+')) { event.preventDefault(); zoomBy(1.25) }
      else if (command && event.key === '-') { event.preventDefault(); zoomBy(0.8) }
      else if (command && event.key === '0') { event.preventDefault(); fit(true) }
      else if (command && event.key === 'a') { event.preventDefault(); select(new Set(latest.current.placements.map(p => p.itemId))) }
      else if (command) return
      else if (event.key === 'Escape') select(new Set())
      else if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); removeSelected() }
      else if (event.key === ']') bringToFront()
      else if (event.key === 'Enter' && ids.size === 1 && !(event.target as HTMLElement).closest('button')) openItem([...ids][0])
      else if (event.key.startsWith('Arrow') && ids.size) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
        commit(latest.current.placements.map(p => ids.has(p.itemId) ? { ...p, x: p.x + dx, y: p.y + dy } : p))
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      spaceHeld.current = false
      surface.current?.removeAttribute('data-pan')
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp) }
  }, [bringToFront, commit, fit, openItem, removeSelected, stepHistory, zoomBy])

  async function exportPicture() {
    setExporting(true)
    try {
      const png = await drawBoard(latest.current.placements, items.current)
      if (await window.crumbs.exportBoard(name, png) === 'saved') toast({ type: 'success', title: 'Picture saved' })
    } catch (error) {
      toast({ type: 'error', title: 'Could not export the board', description: problemText(error) })
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => { if (loaded === 'missing') navigate(placeRoute('boards'), 'replace') }, [loaded])

  const empty = loaded === 'ready' && placements.length === 0

  const onBoard = useMemo(() => new Set(placements.map(placement => placement.itemId)), [placements])

  return <>
    <header className={styles.bar} data-drag>
      <InlineEdit as="h1" variant="title" label="Board name" value={name} className={styles.title} validate={next => next.trim() ? null : 'Give the board a name'}
        onSave={next => window.crumbs.renameBoard(boardId, next.trim()).then(() => setName(next.trim()))} />
      <span className={styles.tools}>
        <AddButton />
        <AddFromLibrary chosen={onBoard} onToggle={toggleFromLibrary} />
        <Button variant="secondary" size="sm" disabled={empty} onClick={() => askAbout({ about: { kind: 'board', id: boardId, name } })}>Ask about this</Button>
        <Button variant="secondary" size="sm" disabled={placements.length < 2} onClick={tidyUp}>Tidy up</Button>
        <Button variant="secondary" size="sm" disabled={empty} loading={exporting} onClick={() => void exportPicture()}>Export picture</Button>
        <Tooltip content="More"><Button variant="ghost" size="sm" iconOnly aria-label="More" onClick={({ currentTarget: more }) => showMenu(more, [
          ...(empty ? [] : [{ label: 'Send to agent', onSelect: () => void pickAgent(placements.map(({ itemId }) => itemId), more) }]),
          { label: 'Delete board', destructive: true, onSelect: () => void deleteBoard(boardId, true) }
        ])}><Icon icon={MoreHorizontalIcon} /></Button></Tooltip>
      </span>
    </header>
    <div className={styles.takenOff}><TakenOff ownerId={boardId} /></div>
    <div ref={surface} className={styles.surface} tabIndex={-1} role="application" aria-label={`${name} board`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onContextMenu={event => {
        event.preventDefault()
        const id = (event.target as HTMLElement).closest<HTMLElement>('[data-piece]')?.dataset.piece
        if (!id) return
        if (!latest.current.selected.has(id)) select(new Set([id]))
        showMenu({ x: event.clientX, y: event.clientY }, [
          { label: 'Open', onSelect: () => openItem(id) },
          { label: 'Bring to front', onSelect: bringToFront },
          { label: 'Remove from board', destructive: true, separatorBefore: true, onSelect: removeSelected }
        ])
      }}>
      <div ref={world} className={styles.world} data-tidying={tidying || undefined}>
        {placements.map(placement => {
          const item = items.current.get(placement.itemId)
          return item && <Piece key={placement.itemId} placement={placement} item={item} selected={selected.has(placement.itemId)} alone={selected.size === 1} live={live.has(placement.itemId)} />
        })}
        {marquee && <div className={styles.marquee} style={{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: marquee.w, height: marquee.h }} />}
        {guides.x !== null && <div className={styles.guide} data-axis="x" style={{ '--at': `${guides.x}px` } as CSSProperties} />}
        {guides.y !== null && <div className={styles.guide} data-axis="y" style={{ '--at': `${guides.y}px` } as CSSProperties} />}
      </div>
      {empty && <EmptyState className={styles.empty} title="This board is empty" description="Use Add from library, or drop anything on this window." />}
    </div>
    {selected.size > 0 && <div className={selectionStyles.bar} role="toolbar" aria-label="Selected items">
      <Button variant="secondary" size="sm" onClick={bringToFront}>Bring to front</Button>
      <Button variant="ghost" size="sm" onClick={removeSelected}>Remove from board</Button>
    </div>}
    <div className={styles.zoom} role="group" aria-label="Zoom">
      <Button variant="ghost" size="sm" iconOnly aria-label="Zoom out" onClick={() => zoomBy(0.8)}><Icon icon={MinusSignIcon} /></Button>
      <Tooltip content="Fit the board"><button type="button" className={styles.percent} onClick={() => fit(true)}>{Math.round(zoom * 100)}%</button></Tooltip>
      <Button variant="ghost" size="sm" iconOnly aria-label="Zoom in" onClick={() => zoomBy(1.25)}><Icon icon={Add01Icon} /></Button>
    </div>
  </>
}
