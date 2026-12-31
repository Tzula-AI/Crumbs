import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MotionConfig, motion, type Transition } from 'motion/react'
import { flushSync } from 'react-dom'
import { Check } from 'lucide-react'
import { Add01Icon, DashboardSquare01Icon, PencilIcon, SquareLock02Icon, SquareUnlock02Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { acceleratorToShortcut } from '@/app/shortcuts'
import { Button } from '@/components/arc/button/button'
import { Icon } from '@/components/arc/lib/icons'
import { formatShortcut } from '@/components/arc/shortcut-recorder/shortcut-recorder'
import type { DockView, ReadWords, Recorded, RecordingPlan, SavedLook } from '@shared/capture'
import type { Board } from '@shared/types'
import { startRecording, type Recorder } from './recorder'
import { Waveform } from './waveform'

const { crumbs } = window
const { dock } = crumbs.capture

const IDLE_MS = 4000
const READING_IDLE_MS = 12_000
const TICK_MS = 1400
const PROBLEM_MS = 6000
const SHORTCUT_PROBLEM_MS = 12_000
const SHADOW_ROOM = 18
const HINT_MS = 1600
const LEVEL_EVERY_MS = 100
const LEVEL_BARS = 12
const SMALL_BARS = 9
const spring: Transition = { type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }

const MARK_KEYS = crumbs.platform === 'darwin' ? '⌘↵' : 'Ctrl+Enter'

type Showing = DockView & { count: number }

export function Dock() {
  const [showing, setShowing] = useState<Showing | null>(null)
  const [lastRecording, setLastRecording] = useState<Recorded | null>(null)
  useEffect(() => {
    let count = 0
    return dock.onView((view) => flushSync(() => {
      if (view.view !== 'note') setLastRecording(null)
      setShowing({ ...view, count: ++count })
    }))
  }, [])
  useSolidAreas(showing?.count)

  return (
    <MotionConfig reducedMotion="user">
      {showing && <View key={showing.count} showing={showing} recording={lastRecording} onRecorded={setLastRecording} />}
    </MotionConfig>
  )
}

function View({ showing, recording, onRecorded }: { showing: Showing; recording: Recorded | null; onRecorded(recorded: Recorded): void }) {
  switch (showing.view) {
    case 'note': return <NoteField saved={showing.saved} message={showing.message} canMarkFirst={showing.canMark} recording={recording} />
    case 'saved': return <Saved />
    case 'removed': return <Brief ms={TICK_MS}><div className="pill removed" data-solid="" data-glass="drawn" role="status">Removed</div></Brief>
    case 'pages': return <Pages thumbs={showing.thumbs} />
    case 'recording': return <RecorderControl isSoundOnly={showing.isSoundOnly} isInsideRegion={showing.isInsideRegion} onRecorded={onRecorded} />
    case 'problem':
      if (showing.problem === 'permission') return <NoPermission />
      if (showing.problem === 'shortcut') return <TakenShortcut accelerator={showing.accelerator} />
      return <Brief ms={PROBLEM_MS}><div className="pill problem" data-solid="" data-glass="drawn" role="alert">{showing.message}</div></Brief>
  }
}

function useSolidAreas(view: number | undefined) {
  useLayoutEffect(() => {
    const report = () => dock.setSolidAreas([...document.querySelectorAll('[data-solid]')].map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return {
        x: Math.floor(left) - SHADOW_ROOM, y: Math.floor(top) - SHADOW_ROOM,
        width: Math.ceil(width) + SHADOW_ROOM * 2, height: Math.ceil(height) + SHADOW_ROOM * 2
      }
    }))
    report()
    const resizes = new ResizeObserver(report)
    const watch = () => {
      resizes.disconnect()
      document.querySelectorAll('[data-solid]').forEach((element) => resizes.observe(element))
      report()
    }
    const changes = new MutationObserver(watch)
    watch()
    changes.observe(document.getElementById('root')!, { childList: true, subtree: true })

    let isOver = false
    const follow = (event: MouseEvent) => {
      const next = event.target instanceof Element && !!event.target.closest('[data-solid]')
      if (next !== isOver) dock.setPointerOverSolid(next)
      isOver = next
    }
    dock.setPointerOverSolid(false)
    window.addEventListener('mousemove', follow)
    window.addEventListener('resize', report)
    return () => {
      resizes.disconnect()
      changes.disconnect()
      window.removeEventListener('mousemove', follow)
      window.removeEventListener('resize', report)
    }
  }, [view])
}

function Brief({ ms, children }: { ms: number; children: ReactNode }) {
  const [isHeld, setHeld] = useState(false)
  useEffect(() => {
    if (isHeld) return
    const timer = setTimeout(() => dock.dismiss(), ms)
    return () => clearTimeout(timer)
  }, [isHeld, ms])
  return <div className="dock"><div onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>{children}</div></div>
}

function Saved() {
  return (
    <Brief ms={TICK_MS}>
      <motion.div className="pill saved" data-solid="" data-glass="drawn" role="status" initial={{ scale: 0.7 }} animate={{ scale: 1 }} transition={spring}>
        <button type="button" aria-label="Saved. Open in Crumbs" title="Open in Crumbs" onClick={() => dock.openSavedItem()}><Check size={20} strokeWidth={2.25} /></button>
      </motion.div>
    </Brief>
  )
}

function NoPermission() {
  return (
    <div className="dock">
      <div className="pill problem" data-solid="" data-glass="drawn" role="alert">
        Crumbs can’t see your screen.
        <Button size="sm" onClick={() => { void crumbs.openScreenPermissionSettings(); dock.dismiss() }}>Allow access</Button>
      </div>
    </div>
  )
}

function TakenShortcut({ accelerator }: { accelerator: string }) {
  return (
    <Brief ms={SHORTCUT_PROBLEM_MS}>
      <div className="pill problem" data-solid="" data-glass="drawn" role="alert">
        Another app uses {formatShortcut(acceleratorToShortcut(accelerator, crumbs.platform), crumbs.platform === 'darwin' ? 'mac' : 'other').text}
        <Button size="sm" onClick={() => { dock.openSettings(); dock.dismiss() }}>Change shortcut</Button>
      </div>
    </Brief>
  )
}

function Pages({ thumbs }: { thumbs: string[] }) {
  useEffect(() => {
    const finish = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === 'Escape') dock.finishPages()
    }
    window.addEventListener('keydown', finish)
    return () => window.removeEventListener('keydown', finish)
  }, [])
  return (
    <div className="dock">
      <div className="pill pages" data-solid="" data-glass="drawn" role="group" aria-label="Pages">
        {thumbs.map((thumb, index) => <img key={index} className="thumb" src={thumb} alt="" />)}
        <Button size="sm" onClick={() => dock.finishPages()}>Done</Button>
      </div>
    </div>
  )
}

function NoteField({ saved, message, canMarkFirst, recording }: { saved: SavedLook; message: string; canMarkFirst: boolean; recording: Recorded | null }) {
  const [note, setNote] = useState('')
  const [board, setBoard] = useState<Board | null>(null)
  const [isPrivate, setPrivate] = useState(false)
  const [isPicking, setPicking] = useState(false)
  const [activity, setActivity] = useState(0)
  const [words, setWords] = useState<ReadWords | null>(null)
  const [isCopied, setCopied] = useState(false)
  const [offersExtension, setOffersExtension] = useState(false)
  const [canMark, setCanMark] = useState(canMarkFirst)
  const [isHandedOver, setHandedOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const lock = useRef<HTMLButtonElement>(null)
  const pencil = useRef<HTMLButtonElement>(null)
  const stay = () => setActivity((count) => count + 1)

  useEffect(() => {
    if (!isPicking) input.current?.focus({ preventScroll: true })
  }, [isPicking])
  useEffect(() => {
    const focus = () => { if (!isPicking) input.current?.focus({ preventScroll: true }) }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [isPicking])
  useEffect(() => dock.onWords(setWords), [])
  useEffect(() => dock.onCopied(() => setCopied(true)), [])
  useEffect(() => dock.onCanMark(setCanMark), [])
  useEffect(() => dock.onOfferExtension(() => setOffersExtension(true)), [])
  useEffect(() => { dock.changeDraft({ note, boardId: board?.id ?? '', isPrivate }) }, [note, board, isPrivate])
  useEffect(() => {
    if (isPicking || isHandedOver) return
    const timer = setTimeout(() => dock.closeNote(), offersExtension || words?.state === 'reading' || words?.state === 'read' ? READING_IDLE_MS : IDLE_MS)
    return () => clearTimeout(timer)
  }, [note, board, isPrivate, isPicking, isHandedOver, activity, words, offersExtension])

  const markUp = () => {
    if (isHandedOver) return
    setHandedOver(true)
    dock.markUp()
  }
  const onMarkKey = (event: KeyboardEvent) => {
    if (!canMark || event.nativeEvent.isComposing || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    event.stopPropagation()
    markUp()
  }
  const onPencilKey = (event: KeyboardEvent) => {
    stay()
    if (event.key === 'Tab') event.shiftKey ? setPicking(true) : lock.current?.focus()
    else if (event.key === 'Escape') dock.closeNote()
    else return
    event.preventDefault()
  }

  const onKey = (event: KeyboardEvent) => {
    stay()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Tab') event.shiftKey ? lock.current?.focus() : setPicking(true)
    else if (event.key === 'Enter' || event.key === 'Escape') dock.closeNote()
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !note) dock.undoSave()
    else return
    event.preventDefault()
  }

  const onLockKey = (event: KeyboardEvent) => {
    stay()
    if (event.key === 'Tab') event.shiftKey ? (pencil.current ? pencil.current.focus() : setPicking(true)) : input.current?.focus()
    else if (event.key === 'Escape') dock.closeNote()
    else return
    event.preventDefault()
  }

  return (
    <div className="dock" onPointerMove={stay}>
      {isPicking && <BoardPicker chosen={board} onChoose={(choice) => { setBoard(choice); setPicking(false) }} onClose={() => setPicking(false)} />}
      {words && !isPicking && <Words words={words} />}
      {offersExtension && !words && !message && !isPicking && (
        <p className="pill message offer" data-solid="" data-glass="drawn">
          The browser extension saves the original file.
          <Button size="sm" onClick={() => dock.openSettings()}>Set it up</Button>
        </p>
      )}
      {message && !isPicking && <p className="pill message" data-solid="" data-glass="drawn" role="status">{message}</p>}
      <motion.div className="pill field" data-marks={canMark || undefined} data-solid="" data-glass="drawn" onKeyDownCapture={onMarkKey} initial={{ scale: 0.94 }} animate={{ scale: 1 }} transition={spring}>
        {saved.look === 'sound' ? <SoundThumb recording={recording} /> : (
          <button type="button" className="open" aria-label="Open in Crumbs" title="Open in Crumbs" onClick={() => dock.openSavedItem()}><Thumb saved={saved} recording={recording} /></button>
        )}
        <input ref={input} value={note} maxLength={4000} aria-label="Note" placeholder={isCopied ? 'Copied. Add a note' : 'Add a note'} onChange={(event) => setNote(event.target.value)} onKeyDown={onKey} />
        {canMark && <button ref={pencil} type="button" className="pin edge" aria-label="Mark up" title={`Mark up (${MARK_KEYS})`} onClick={markUp} onKeyDown={onPencilKey}>
          <Icon icon={PencilIcon} size={18} />
        </button>}
        <button ref={lock} type="button" className="pin edge lock" aria-label="Keep private" aria-pressed={isPrivate} title="Keep private" onClick={() => setPrivate(!isPrivate)} onKeyDown={onLockKey}>
          <Icon icon={isPrivate ? SquareLock02Icon : SquareUnlock02Icon} size={18} />
        </button>
        <button type="button" className="pin" data-chosen={board ? '' : undefined} aria-label={board ? `On ${board.name}` : 'Add to a board'} title={board?.name ?? 'Add to a board'} aria-expanded={isPicking} onClick={() => setPicking(!isPicking)}>
          {board ? <><BoardCover board={board} /><span>{board.name}</span></> : <Icon icon={DashboardSquare01Icon} size={18} />}
        </button>
      </motion.div>
    </div>
  )
}

function Words({ words }: { words: ReadWords }) {
  const [isCopied, setCopied] = useState(false)
  switch (words.state) {
    case 'off': return (
      <p className="pill message offer" data-solid="" data-glass="drawn">
        Find by meaning can read this text.
        <Button size="sm" onClick={() => dock.openSettings()}>Turn on</Button>
      </p>
    )
    case 'downloading': return <p className="pill message" data-solid="" data-glass="drawn" role="status">Find by meaning is still downloading</p>
    case 'reading': return <p className="pill message" data-solid="" data-glass="drawn" role="status">Reading the text</p>
    case 'none': return <p className="pill message" data-solid="" data-glass="drawn" role="status">No text found</p>
    case 'failed': return <p className="pill message" data-solid="" data-glass="drawn" role="status">The text could not be read</p>
    case 'read': return (
      <section className="read-words" data-solid="" data-glass="drawn" aria-label="Text in the picture">
        <p>{words.words}</p>
        <div onMouseDown={(event) => event.preventDefault()}>
          <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(words.words).then(() => setCopied(true))}>{isCopied ? 'Copied' : 'Copy'}</Button>
        </div>
      </section>
    )
  }
}

function BoardCover({ board }: { board: Board }) {
  return board.covers[0] ? <img src={board.covers[0]} alt="" /> : <i><Icon icon={DashboardSquare01Icon} size={14} /></i>
}

function BoardPicker({ chosen, onChoose, onClose }: { chosen: Board | null; onChoose(board: Board): void; onClose(): void }) {
  const [boards, setBoards] = useState<Board[]>([])
  const [filter, setFilter] = useState('')
  const [isNaming, setNaming] = useState(false)
  const [active, setActive] = useState(0)
  const [problem, setProblem] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const activeRow = useRef<HTMLButtonElement>(null)
  const wanted = filter.trim().toLowerCase()
  const shown = isNaming ? [] : boards.filter(({ name }) => name.toLowerCase().includes(wanted))

  useEffect(() => {
    void crumbs.boards().then(setBoards, () => setProblem('Your boards could not be read.'))
    input.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => { void activeRow.current?.scrollIntoView({ block: 'nearest' }) }, [active])

  const createBoard = async () => {
    const name = filter.trim()
    if (!name) {
      setNaming(true)
      return input.current?.focus()
    }
    try {
      onChoose(await crumbs.createBoard(name))
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'This board could not be made.')
    }
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') setActive(Math.min(active + 1, shown.length))
    else if (event.key === 'ArrowUp') setActive(Math.max(active - 1, 0))
    else if (event.key === 'Enter') active < shown.length ? onChoose(shown[active]) : void createBoard()
    else if (event.key === 'Escape' || event.key === 'Tab') onClose()
    else return
    event.preventDefault()
  }

  const row = (index: number) => ({ ref: index === active ? activeRow : undefined, 'data-active': index === active || undefined, onPointerMove: () => setActive(index) })
  return (
    <motion.div className="boards" data-solid="" data-glass="drawn" role="menu" aria-label="Boards" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
      <input ref={input} value={filter} aria-label={isNaming ? 'Board name' : 'Find a board'} placeholder={isNaming ? 'Board name' : 'Find a board'} maxLength={120}
        onChange={(event) => { setFilter(event.target.value); setActive(0); setProblem('') }} onKeyDown={onKey} />
      {problem && <p role="alert">{problem}</p>}
      {shown.length > 0 && (
        <div className="board-rows">
          {shown.map((board, index) => (
            <button key={board.id} type="button" role="menuitemradio" aria-checked={board.id === chosen?.id} className="board-row" {...row(index)} onClick={() => onChoose(board)}>
              <BoardCover board={board} /><span>{board.name}</span>{board.id === chosen?.id && <Icon icon={Tick02Icon} />}
            </button>
          ))}
        </div>
      )}
      <button type="button" role="menuitem" className="board-row" {...row(shown.length)} onClick={() => void createBoard()}>
        <i><Icon icon={Add01Icon} /></i><span>{filter.trim() ? `New board “${filter.trim()}”` : 'New board'}</span>
      </button>
    </motion.div>
  )
}

function useBlobAddress(recording: Recorded | null): string {
  const [address, setAddress] = useState('')
  useEffect(() => {
    if (!recording) return
    const next = URL.createObjectURL(new Blob([new Uint8Array(recording.bytes)], { type: recording.mime }))
    setAddress(next)
    return () => URL.revokeObjectURL(next)
  }, [recording])
  return address
}

function Thumb({ saved, recording }: { saved: Exclude<SavedLook, { look: 'sound' }>; recording: Recorded | null }) {
  switch (saved.look) {
    case 'picture': return <img className="thumb" src={saved.thumb} alt="" />
    case 'colours': return <span className="thumb colours">{saved.colors.map((color) => <i key={color} style={{ background: color }} />)}</span>
    case 'words': return <span className="words" title={saved.words}>{saved.words}</span>
    case 'video': return <VideoThumb recording={recording} />
  }
}

function VideoThumb({ recording }: { recording: Recorded | null }) {
  const address = useBlobAddress(recording)
  return <video className="thumb" src={address || undefined} autoPlay loop muted />
}

function SoundThumb({ recording }: { recording: Recorded | null }) {
  const address = useBlobAddress(recording)
  const audio = useRef<HTMLAudioElement>(null)
  const [progress, setProgress] = useState<number | undefined>()
  const isPlaying = progress !== undefined
  const waveform = recording?.kind === 'sound' ? recording.waveform : []
  const every = Math.ceil(waveform.length / SMALL_BARS) || 1
  const toggle = () => {
    if (isPlaying) audio.current?.pause()
    else void audio.current?.play()
  }
  return (
    <button type="button" className="thumb sound" aria-label={isPlaying ? 'Pause' : 'Play'} title={isPlaying ? 'Pause' : 'Play'} onClick={toggle}>
      <Waveform bars={waveform.filter((_, index) => index % every === 0)} progress={progress} />
      <audio ref={audio} src={address || undefined} onPlay={() => setProgress(0)} onPause={() => setProgress(undefined)}
        onTimeUpdate={({ currentTarget }) => !currentTarget.paused && setProgress(currentTarget.currentTime / currentTarget.duration)} />
    </button>
  )
}

function RecorderControl({ isSoundOnly, isInsideRegion, onRecorded }: { isSoundOnly: boolean; isInsideRegion: boolean; onRecorded(recorded: Recorded): void }) {
  const [elapsedMs, setElapsedMs] = useState(0)
  const [limitMs, setLimitMs] = useState(60_000)
  const [levels, setLevels] = useState<number[]>(() => Array(LEVEL_BARS).fill(0))
  const [stopKeys, setStopKeys] = useState('↵')
  const starting = useRef<Promise<Recorder> | null>(null)
  const isDone = useRef(false)

  const stop = async () => {
    if (isDone.current || !starting.current) return
    isDone.current = true
    try {
      const recorded = await (await starting.current).stop()
      onRecorded(recorded)
      dock.recorded(recorded)
    } catch (error) {
      dock.recordingFailed(error instanceof Error && error.message ? error.message : 'The recording could not be saved.')
    }
  }
  const cancel = () => {
    if (isDone.current) return
    isDone.current = true
    void starting.current?.then((recorder) => recorder.cancel(), () => {})
    dock.cancelRecording()
  }
  const latest = useRef({ stop })
  latest.current = { stop }

  useEffect(() => {
    let watching: number | undefined
    const begin = async (plan: RecordingPlan) => {
      setLimitMs(plan.limitMs)
      if (isInsideRegion) {
        await new Promise((done) => setTimeout(done, HINT_MS))
        dock.hideRecorder()
      }
      const recorder = await startRecording(plan)
      dock.recordingStarted()
      const startedAt = performance.now()
      watching = window.setInterval(() => {
        const elapsed = performance.now() - startedAt
        setElapsedMs(elapsed)
        if (isSoundOnly) setLevels((before) => [...before.slice(1), Math.min(1, recorder.level() * 1.6)])
        if (elapsed >= plan.limitMs) void latest.current.stop()
      }, LEVEL_EVERY_MS)
      return recorder
    }
    const stopListening = dock.onRecord((plan) => {
      starting.current = begin(plan)
      starting.current.catch((error: unknown) => {
        if (isDone.current) return
        isDone.current = true
        dock.recordingFailed(error instanceof Error && error.message ? error.message : 'The recording could not start.')
      })
    })
    const stopStopping = dock.onStopRecording(() => void latest.current.stop())
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        void latest.current.stop()
      }
    }
    window.addEventListener('keydown', onKey)
    void crumbs.settings().then(({ shortcutCapture }) => {
      if (shortcutCapture) setStopKeys(formatShortcut(acceleratorToShortcut(shortcutCapture, crumbs.platform), crumbs.platform === 'darwin' ? 'mac' : 'other').text)
    }, () => {})
    return () => {
      if (!isDone.current) void starting.current?.then((recorder) => recorder.cancel(), () => {})
      isDone.current = true
      clearInterval(watching)
      stopListening()
      stopStopping()
      window.removeEventListener('keydown', onKey)
    }
  }, [isInsideRegion, isSoundOnly])

  const seconds = Math.floor(elapsedMs / 1000)
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const round = 2 * Math.PI * 7
  return (
    <div className="dock" data-place="middle">
      <div className="pill recorder" data-solid="" data-glass="drawn" role="group" aria-label={isSoundOnly ? 'Recording sound' : 'Recording'}>
        {isInsideRegion ? <span className="hint">Press {stopKeys} to stop</span> : (
          <>
            <time title="Stops by itself at 1:00">
              {isSoundOnly ? <Waveform bars={levels} /> : (
                <svg className="ring" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <circle cx="9" cy="9" r="7" stroke="color-mix(in oklab, var(--danger) 24%, transparent)" />
                  <circle cx="9" cy="9" r="7" stroke="var(--danger)" strokeLinecap="round" strokeDasharray={round} strokeDashoffset={round * (1 - elapsedMs / limitMs)} transform="rotate(-90 9 9)" />
                </svg>
              )}
              {clock}
            </time>
            <Button size="sm" onClick={() => void stop()}>Stop</Button>
            <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
          </>
        )}
      </div>
    </div>
  )
}
