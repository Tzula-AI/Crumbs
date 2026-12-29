import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject, type WheelEvent } from 'react'
import { motion } from 'motion/react'
import { AppWindow, ArrowDownToLine, AudioLines, Monitor, Music, Pipette, Repeat, Snowflake, Type, Video, type LucideIcon } from 'lucide-react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/arc/button/button'
import { SECRET_COPY } from '@shared/copied'
import type { Flight, OverlayExtras, OverlayOpening, Part, PickMode, Point, Rect, Size } from '@shared/capture'
import { readDropped } from './dropped'
import { startLevel } from './levels'
import { CrumbsMark } from './mark'
import { colorAt, paletteIn, toPixels, type Pixels } from './pixels'
import { playPop } from './pop'

const { capture: { overlay } } = window.crumbs

type Tool = 'window' | 'screen' | 'scrolling' | 'video' | 'sound' | 'song' | 'colour' | 'text'

const TOOLS: { id: Tool; key: string; cap: string; name: string; icon: LucideIcon }[] = [
  { id: 'window', key: ' ', cap: 'Space', name: 'Window', icon: AppWindow },
  { id: 'screen', key: 'f', cap: 'F', name: 'Whole screen', icon: Monitor },
  { id: 'scrolling', key: 's', cap: 'S', name: 'Scrolling page', icon: ArrowDownToLine },
  { id: 'video', key: 'v', cap: 'V', name: 'Video', icon: Video },
  { id: 'sound', key: 'a', cap: 'A', name: 'Sound', icon: AudioLines },
  { id: 'song', key: 'd', cap: 'D', name: 'Song', icon: Music },
  { id: 'colour', key: 'c', cap: 'C', name: 'Colour', icon: Pipette },
  { id: 'text', key: 't', cap: 'T', name: 'Text', icon: Type }
]

const DRAG_THRESHOLD = 4
const WHEEL_GAP_MS = 180
const LOUPE_CELLS = 11
const REMOVED_MS = 1200
const LABEL_HEIGHT = 30
const NO_EXTRAS: OverlayExtras = { song: null, offersScrollingPage: false }

type Scene =
  | { shows: 'nothing' }
  | { shows: 'choosing'; opening: OverlayOpening; count: number }
  | { shows: 'flight'; flight: Flight }
  | { shows: 'recording'; region: Rect }

const placed = ({ x, y, width, height }: Rect): CSSProperties => ({ left: x, top: y, width, height })
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const span = (from: Point, to: Point): Rect => ({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) })

export function Overlay() {
  const [scene, setScene] = useState<Scene>({ shows: 'nothing' })
  const [extras, setExtras] = useState(NO_EXTRAS)

  useEffect(() => {
    let count = 0
    const stops = [
      overlay.onOpen((opening) => flushSync(() => {
        setExtras(NO_EXTRAS)
        setScene({ shows: 'choosing', opening, count: ++count })
      })),
      overlay.onExtras(setExtras),
      overlay.onFlight((flight) => flushSync(() => setScene({ shows: 'flight', flight }))),
      overlay.onTaken(playPop),
      overlay.onRecording((region) => flushSync(() => setScene({ shows: 'recording', region }))),
      overlay.onClear(() => flushSync(() => setScene({ shows: 'nothing' })))
    ]
    return () => stops.forEach((stop) => stop())
  }, [])

  switch (scene.shows) {
    case 'choosing': return <Chooser key={scene.count} opening={scene.opening} extras={extras} />
    case 'flight': return <FlyingPicture flight={scene.flight} />
    case 'recording': return <div className="recorded-region" style={placed(scene.region)} />
    default: return null
  }
}

function FlyingPicture({ flight: { thumb, from, to } }: { flight: Flight }) {
  return (
    <motion.img
      className="flight" src={thumb} alt="" style={placed(from)}
      initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
      animate={{ x: to.x - 113 - (from.x + from.width / 2), y: to.y - (from.y + from.height / 2), scale: Math.min(44 / from.width, 30 / from.height), opacity: [1, 1, 0] }}
      transition={{ type: 'spring', stiffness: 260, damping: 30, opacity: { duration: 0.45, times: [0, 0.8, 1] } }}
    />
  )
}

interface Target {
  levels: Part[]
  index: number
  showsTrail: boolean
}

function usePixels() {
  const [pixels, setPixels] = useState<Pixels | null>(null)
  const loading = useRef<Promise<void> | null>(null)
  const load = () => (loading.current ??= overlay.picture().then((picture) => setPixels(toPixels(picture)), () => { loading.current = null }))
  return { pixels, load }
}

function Chooser({ opening, extras }: { opening: OverlayOpening; extras: OverlayExtras }) {
  const { size, barCenter, buttonCenter, lastArea, pageThumbs } = opening
  const [showsLastArea, setShowsLastArea] = useState(false)
  const [mode, setMode] = useState<PickMode>(opening.mode)
  const [letters, setLetters] = useState(opening.showsLetters)
  const [isFrozen, setFrozen] = useState(false)
  const [target, setTarget] = useState<Target | null>(null)
  const [pointer, setPointer] = useState(opening.pointer)
  const pointerNow = useRef(opening.pointer)
  const [isSettled, setSettled] = useState(false)
  const [drag, setDrag] = useState<Rect | null>(null)
  const [wasRemoved, setRemoved] = useState(false)
  const { pixels, load } = usePixels()
  const press = useRef<(Point & { moved: boolean }) | null>(null)
  const lastWheel = useRef(0)
  const asked = useRef(0)
  const askedAt = useRef(opening.pointer)
  const answer = useRef<Promise<void>>(Promise.resolve())
  const shown = useRef<Target | null>(null)
  const bar = useRef<HTMLDivElement>(null)

  const show = (next: Target | null) => {
    shown.current = next
    setTarget(next)
  }

  const lookAt = (point: Point, wanted: PickMode) => {
    if (wanted === 'colour') return
    const question = ++asked.current
    askedAt.current = point
    answer.current = overlay.partsAt(point, wanted).catch(() => []).then((levels) => {
      const current = shown.current
      if (question !== asked.current) return
      if (current ? levels.length === current.levels.length && levels.every(({ id }, index) => id === current.levels[index].id) : !levels.length) return
      show(levels.length ? { levels, index: startLevel(levels), showsTrail: false } : null)
    })
  }

  useEffect(() => { lookAt(opening.pointer, opening.mode) }, [])
  useEffect(() => {
    const idle = requestIdleCallback(() => void load())
    return () => cancelIdleCallback(idle)
  }, [])
  const freezeNow = useRef(() => {})
  freezeNow.current = () => { if (!isFrozen && !press.current) void freeze(false) }
  useEffect(() => overlay.onFreeze(() => freezeNow.current()), [])
  const lookAgain = useRef(() => {})
  lookAgain.current = () => { if (!press.current && !shown.current?.showsTrail) lookAt(pointerNow.current, mode) }
  useEffect(() => overlay.onPartsReady((isLast) => {
    if (isLast) setSettled(true)
    lookAgain.current()
  }), [])
  useEffect(() => overlay.onRemoved(() => setRemoved(true)), [])
  useEffect(() => {
    if (!wasRemoved) return
    const timer = setTimeout(() => setRemoved(false), REMOVED_MS)
    return () => clearTimeout(timer)
  }, [wasRemoved])

  const freeze = async (isAskedFor = true) => {
    if (!isFrozen) await load()
    setFrozen(!isFrozen)
    overlay.setFrozen(!isFrozen, isAskedFor)
  }

  const use = (tool: Tool, addsPage = false) => {
    if (tool === 'screen') return overlay.save({ what: 'screen' }, addsPage)
    if (tool === 'sound') return overlay.record(null)
    if (tool === 'song') return void (extras.song && overlay.save({ what: 'song' }, false))
    if (tool === 'scrolling' && !extras.offersScrollingPage) return
    const next = tool === mode ? 'part' : tool
    if (next === 'colour') void load()
    setMode(next)
    setDrag(null)
    show(null)
    lookAt(pointerNow.current, next)
  }

  const step = (by: 1 | -1) => {
    const current = shown.current
    if (!current || mode === 'colour') return
    const index = clamp(current.index + by, 0, current.levels.length - 1)
    if (index !== current.index) show({ ...current, index, showsTrail: true })
  }

  const takeTarget = async (point: Point, addsPage: boolean) => {
    if (mode === 'colour') return void (pixels && overlay.save({ what: 'colours', colors: [colorAt(pixels, point, size)] }, false))
    if (Math.hypot(point.x - askedAt.current.x, point.y - askedAt.current.y) >= DRAG_THRESHOLD) lookAt(point, mode)
    for (let question = -1; question !== asked.current;) {
      question = asked.current
      await answer.current
    }
    const part = shown.current?.levels[shown.current.index]
    if (!part) return
    if (mode === 'video') overlay.record(part.bounds)
    else overlay.save({ what: 'part', part, mode }, addsPage)
  }

  const takeArea = (area: Rect, addsPage: boolean) => {
    if (mode === 'colour') return void (pixels && overlay.save({ what: 'colours', colors: paletteIn(pixels, area, size) }, false))
    if (mode === 'video') overlay.record(area)
    else overlay.save({ what: 'area', area, mode }, addsPage)
  }

  const changeLetters = () => {
    setLetters(!letters)
    overlay.setLettersShown(!letters)
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const key = event.key.toLowerCase()
    const tool = TOOLS.find((candidate) => candidate.key === key)
    if (key === 'arrowup') step(1)
    else if (key === 'arrowdown') step(-1)
    else if (event.repeat) return
    else if (tool) use(tool.id, event.shiftKey)
    else if (key === 'e') void freeze()
    else if (key === 'r') overlay.repeatLastArea()
    else if (key === 'z') overlay.undoLastSave()
    else if (key === '?') changeLetters()
    else if (key === 'escape') overlay.close()
    else if (key === 'enter') void takeTarget(pointer, event.shiftKey)
    else return
    event.preventDefault()
  }
  const onPaste = async (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    event.preventDefault()
    const { files, inputs } = await readDropped(event.clipboardData)
    if (await window.crumbs.isCopySecret()) return window.crumbs.capture.showProblem(SECRET_COPY)
    if (files.length) await overlay.saveFiles(files).catch((error: unknown) => error instanceof Error && window.crumbs.capture.showProblem(error.message))
    else if (inputs.length) overlay.saveDropped(inputs)
  }
  const handlers = useRef({ onKey, onPaste })
  handlers.current = { onKey, onPaste }
  useEffect(() => {
    const key = (event: KeyboardEvent) => handlers.current.onKey(event)
    const paste = (event: ClipboardEvent) => void handlers.current.onPaste(event)
    window.addEventListener('keydown', key)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('paste', paste)
    }
  }, [])

  const isOnControl = (event: { target: EventTarget }) => event.target instanceof Element && !!event.target.closest('[data-control]')

  const down = (event: PointerEvent) => {
    if (event.button !== 0 || isOnControl(event)) return
    press.current = { x: event.clientX, y: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event: PointerEvent) => {
    const point = { x: event.clientX, y: event.clientY }
    const from = press.current
    pointerNow.current = point
    setPointer(point)
    if (from) {
      if (mode === 'window' || mode === 'scrolling') return
      if (!from.moved && Math.hypot(point.x - from.x, point.y - from.y) < DRAG_THRESHOLD) return
      from.moved = true
      return setDrag(span(from, point))
    }
    if (!isOnControl(event)) lookAt(point, mode)
  }

  const up = (event: PointerEvent) => {
    const from = press.current
    press.current = null
    if (!from) return
    if (!from.moved) return void takeTarget({ x: event.clientX, y: event.clientY }, event.shiftKey)
    const area = span(from, { x: event.clientX, y: event.clientY })
    if (area.width >= 1 && area.height >= 1) takeArea(area, event.shiftKey)
    else setDrag(null)
  }

  const wheel = (event: WheelEvent) => {
    if (!event.deltaY || event.timeStamp - lastWheel.current < WHEEL_GAP_MS) return
    lastWheel.current = event.timeStamp
    step(event.deltaY < 0 ? 1 : -1)
  }

  const part = !drag && mode !== 'colour' && target ? target.levels[target.index] : null
  useLayoutEffect(() => { if (part && !isSettled) overlay.outlined(part.bounds) }, [part, isSettled])
  const palette = drag && mode === 'colour' && pixels ? paletteIn(pixels, drag, size) : []
  const showsPicture = pixels && (isFrozen || mode === 'colour')

  return (
    <div className="overlay" data-mode={mode} data-settled={isSettled || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { press.current = null; setDrag(null) }} onWheel={wheel}>
      {showsPicture && <Still pixels={pixels} />}
      {!part && !drag && <div className="dimmed" />}
      {part && <div className="part" style={placed(part.bounds)} />}
      {part && target && <Label target={target} mode={mode} bounds={part.bounds} size={size} />}
      {lastArea && !drag && showsLastArea && <div className="last-area" style={placed(lastArea)} />}
      {drag && <div className="dragged" style={placed(drag)} />}
      {drag && palette.length > 0 && (
        <div className="palette" data-glass="drawn" style={{ left: Math.min(drag.x + drag.width + 12, size.width - 150), top: clamp(drag.y + drag.height - 28, 8, size.height - 40) }}>
          {palette.map((color) => <i key={color} style={{ background: color }} />)}
        </div>
      )}
      {mode === 'colour' && !drag && pixels && <Loupe pixels={pixels} pointer={pointer} size={size} />}
      {buttonCenter && (
        <button type="button" className="orb resting" data-control="" aria-label="Close" style={{ left: buttonCenter.x - 22, top: buttonCenter.y - 22 }} onClick={() => overlay.close()}>
          <CrumbsMark size={24} />
        </button>
      )}
      {pageThumbs.length > 0 && (
        <div className="pill pages" data-glass="drawn" data-control="" role="group" aria-label="Pages" style={{ left: barCenter.x, top: barCenter.y - 54 }}>
          {pageThumbs.map((thumb, index) => <img key={index} className="thumb" src={thumb} alt="" />)}
          <Button size="sm" onClick={() => overlay.finishPages()}>Done</Button>
        </div>
      )}
      {wasRemoved && <div className="pill removed" data-glass="drawn" role="status" style={{ left: barCenter.x, top: barCenter.y - (pageThumbs.length ? 108 : 54) }}>Removed</div>}
      {pixels && <Behind pixels={pixels} size={size} bar={bar} />}
      <div ref={bar} className="pill bar" data-glass={pixels ? '' : 'drawn'} data-control="" role="toolbar" aria-label="Capture" style={{ left: barCenter.x, top: barCenter.y }}>
        {TOOLS.filter(({ id }) => (id !== 'song' || extras.song) && (id !== 'scrolling' || extras.offersScrollingPage)).map(({ id, name, cap, icon: ToolIcon }) => {
          const label = id === 'song' && extras.song ? [extras.song.title, extras.song.artist].filter(Boolean).join(' by ') : name
          return (
            <button key={id} type="button" tabIndex={-1} aria-pressed={id === mode} aria-label={label} onClick={(event) => use(id, event.shiftKey)}>
              {id === 'song' && extras.song?.artworkUrl ? <img src={extras.song.artworkUrl} alt="" /> : <ToolIcon size={17} strokeWidth={1.75} />}
              {letters && <kbd>{cap}</kbd>}
            </button>
          )
        })}
        {lastArea && (
          <button type="button" tabIndex={-1} aria-label="Same area again" onPointerEnter={() => setShowsLastArea(true)} onPointerLeave={() => setShowsLastArea(false)} onClick={() => overlay.repeatLastArea()}>
            <Repeat size={17} strokeWidth={1.75} />
            {letters && <kbd>R</kbd>}
          </button>
        )}
        <button type="button" tabIndex={-1} aria-pressed={isFrozen} aria-label="Freeze the screen" onClick={() => void freeze()}>
          <Snowflake size={17} strokeWidth={1.75} />
          {letters && <kbd>E</kbd>}
        </button>
      </div>
    </div>
  )
}

function Label({ target: { levels, index, showsTrail }, mode, bounds, size }: { target: Target; mode: PickMode; bounds: Rect; size: Size }) {
  const start = clamp(index - 1, 0, Math.max(0, levels.length - 3))
  const names = showsTrail ? levels.slice(start, start + 3) : [levels[index]]
  const isInside = bounds.y < LABEL_HEIGHT || bounds.height > size.height * 0.62
  const place = isInside ? { left: Math.max(bounds.x, 0) + 8, top: Math.max(bounds.y, 0) + 8 } : { left: Math.max(bounds.x, 4), top: bounds.y - LABEL_HEIGHT }
  return (
    <div className="part-label" data-glass="dark drawn" style={place}>
      {names.map((part) => <span key={part.id} data-on={part === levels[index] || undefined}>{mode === 'text' ? 'Text' : part.name}</span>)}
    </div>
  )
}

function Behind({ pixels, size, bar }: { pixels: Pixels; size: Size; bar: RefObject<HTMLDivElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const draw = () => {
      const { left, top, width, height } = bar.current!.getBoundingClientRect()
      const scale = pixels.width / size.width
      const x = Math.round(left * scale)
      const y = Math.round(top * scale)
      const sheet = canvas.current!
      sheet.width = Math.round(width * scale)
      sheet.height = Math.round(height * scale)
      Object.assign(sheet.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
      sheet.getContext('2d')!.putImageData(new ImageData(pixels.rgba, pixels.width, pixels.height), -x, -y, x, y, sheet.width, sheet.height)
    }
    const resizes = new ResizeObserver(draw)
    resizes.observe(bar.current!)
    return () => resizes.disconnect()
  }, [pixels, size, bar])
  return <canvas ref={canvas} className="behind" />
}

function Still({ pixels }: { pixels: Pixels }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    canvas.current!.getContext('2d')!.putImageData(new ImageData(pixels.rgba, pixels.width, pixels.height), 0, 0)
  }, [pixels])
  return <canvas ref={canvas} className="still" width={pixels.width} height={pixels.height} />
}

function Loupe({ pixels, pointer, size }: { pixels: Pixels; pointer: Point; size: Size }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const middle = (LOUPE_CELLS - 1) / 2
    const left = Math.floor((pointer.x * pixels.width) / size.width) - middle
    const top = Math.floor((pointer.y * pixels.height) / size.height) - middle
    const cells = new ImageData(LOUPE_CELLS, LOUPE_CELLS)
    for (let row = 0; row < LOUPE_CELLS; row++) {
      for (let column = 0; column < LOUPE_CELLS; column++) {
        const from = (clamp(top + row, 0, pixels.height - 1) * pixels.width + clamp(left + column, 0, pixels.width - 1)) * 4
        cells.data.set(pixels.rgba.subarray(from, from + 4), (row * LOUPE_CELLS + column) * 4)
      }
    }
    canvas.current!.getContext('2d')!.putImageData(cells, 0, 0)
  }, [pixels, pointer, size])
  const left = pointer.x + 128 > size.width ? pointer.x - 110 : pointer.x + 18
  const top = pointer.y + 150 > size.height ? pointer.y - 138 : pointer.y + 18
  return (
    <div className="loupe" style={{ left, top }}>
      <span><canvas ref={canvas} width={LOUPE_CELLS} height={LOUPE_CELLS} /><i /></span>
      <code data-glass="dark drawn">{colorAt(pixels, pointer, size).toUpperCase()}</code>
    </div>
  )
}
