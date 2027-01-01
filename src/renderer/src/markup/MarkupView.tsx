import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Add01Icon, MinusSignIcon } from '@hugeicons/core-free-icons'
import type { Size } from '@shared/capture'
import { colorsFor, commentsIn, mostMarks, type Mark, type MarkColor, type Markup } from '@shared/marks'
import type { Page } from '@shared/types'
import { problemText } from '@/app/actions'
import { holdRoute, navigate } from '@/app/route'
import { Button } from '@/components/arc/button/button'
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog'
import { Icon } from '@/components/arc/lib/icons'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { isEditable, overlayOpen } from '@/ui/keys'
import { useMenu } from '@/ui/menu'
import { tellBinned } from './binned'
import { Canvas } from './Canvas'
import { Comments } from './Comments'
import { copyWithComments, drawFinished, type OriginalPicture } from './draw'
import { fontOf, moved, recolored, styleFor } from './shapes'
import { Toolbar } from './Toolbar'
import { tools, type Tool } from './tools'
import { useCamera } from './useCamera'
import { useMarks } from './useMarks'
import styles from './MarkupView.module.css'

const COPIED_SHOWN_MS = 1600
const NOTICE_MS = 12_000
const HIDE_NOTICE = 'hide-notice'
const STEP_PX = 1
const BIG_STEP_PX = 10

interface Opened { markup: Markup; original: OriginalPicture; image: HTMLImageElement }
interface MarkupViewProps { id: string; isGone: boolean; pages: Page[]; page: number; isNew: boolean; onPage(page: number): void }

export function MarkupView(props: MarkupViewProps) {
  const { id, page } = props
  const { toast } = useToastStack()
  const [opened, setOpened] = useState<Opened | null>(null)

  useEffect(() => {
    let isCurrent = true
    let address = ''
    const open = async () => {
      const markup = await window.crumbs.markup(id, page)
      if (markup.problem) throw new Error(markup.problem)
      const original = await window.crumbs.originalPicture(id, page)
      const image = new Image()
      address = image.src = URL.createObjectURL(new Blob([original.bytes as BlobPart], { type: original.mime }))
      await Promise.all([image.decode(), document.fonts.load(fontOf(16))])
      if (isCurrent) setOpened({ markup, original, image })
    }
    open().catch(error => {
      if (!isCurrent) return
      toast({ type: 'error', title: 'Could not open this for marking up', description: problemText(error) })
      navigate({ markup: '' }, 'replace')
    })
    return () => {
      isCurrent = false
      URL.revokeObjectURL(address)
    }
  }, [id, page, toast])

  return <section className={styles.view} aria-label="Mark up">{opened && <Editor {...props} opened={opened} />}</section>
}

function Editor({ id, isGone, pages, page, isNew, onPage, opened: { markup, original, image } }: MarkupViewProps & { opened: Opened }) {
  const { toast, update, dismiss } = useToastStack()
  const showMenu = useMenu()
  const size = useMemo<Size>(() => ({ width: image.naturalWidth, height: image.naturalHeight }), [image])
  const style = useMemo(() => styleFor(size), [size])
  const draw = useCallback((marks: readonly Mark[]) => drawFinished(image, original, marks), [image, original])
  const onHidden = useCallback(() => {
    if (!isNew) toast({ id: 'hidden', title: 'Hidden from now on', description: 'Earlier copies may still show it.' })
  }, [isNew, toast])
  const { marks, change, undo, redo, canUndo, canRedo, isSaving, hasSaved, wasDeleted, isUnsavedNow, save } = useMarks({ id, page, opened: markup, draw, onHidden })
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const stopGesture = useRef(() => false)
  const mayLeave = useRef(false)
  const isFinishing = useRef(false)
  const camera = useCamera(stage, size)
  const [tool, setTool] = useState<Tool>(isNew ? 'arrow' : 'select')
  const [color, setColor] = useState<MarkColor>('red')
  const [highlight, setHighlight] = useState<MarkColor>('yellow')
  const [selectedId, setSelectedId] = useState('')
  const [typingId, setTypingId] = useState('')
  const [wanted, setWanted] = useState<{ id: string } | null>(null)
  const [isPanning, setPanning] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const [isCopied, setCopied] = useState(false)
  const selected = marks.find(mark => mark.id === selectedId)
  const comments = marks.filter(mark => mark.kind === 'comment')
  const colorOf = selected?.kind ?? tool
  const nextColor = tool === 'highlight' ? highlight : color

  useEffect(() => { root.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => holdRoute(() => {
    if (mayLeave.current || !isUnsavedNow()) return true
    setAsking(true)
    return false
  }), [isUnsavedNow])
  useEffect(() => {
    if (!isCopied) return
    const timer = setTimeout(() => setCopied(false), COPIED_SHOWN_MS)
    return () => clearTimeout(timer)
  }, [isCopied])

  const chooseTool = (next: Tool) => {
    setTool(next)
    setSelectedId('')
  }
  const chooseColor = (next: MarkColor) => {
    if (!colorsFor(colorOf).includes(next)) return
    if (colorOf === 'highlight') setHighlight(next)
    else setColor(next)
    if (selected) change(before => before.map(mark => mark.id === selected.id ? recolored(mark, next) : mark))
  }
  const edit = (mark: Mark) => {
    if (mark.kind === 'text') setTypingId(mark.id)
    if (mark.kind === 'comment') setWanted({ id: mark.id })
  }
  const add = (mark: Mark) => {
    if (marks.length >= mostMarks) return void toast({ type: 'error', title: `A picture can have ${mostMarks} marks` })
    change(before => [...before, mark], mark.kind === 'text' ? `text:${mark.id}` : '')
    setSelectedId(mark.id)
    edit(mark)
    if (mark.kind === 'hide') tellOnce()
  }
  const tellOnce = () => {
    if (localStorage.getItem(HIDE_NOTICE)) return
    localStorage.setItem(HIDE_NOTICE, 'shown')
    toast({ id: HIDE_NOTICE, title: 'Crumbs keeps the original on this computer', description: 'Everything you share or copy from now on shows the black block.', duration: NOTICE_MS })
  }
  const replace = (mark: Mark, joins = '') => change(before => before.map(other => other.id === mark.id ? mark : other), joins)
  const remove = (gone: string) => {
    change(before => before.filter(mark => mark.id !== gone))
    setSelectedId('')
  }
  const endWriting = (written: string) => {
    setTypingId('')
    change(before => before.filter(mark => mark.id !== written || mark.kind !== 'text' || mark.text.trim()), `text:${written}`)
  }

  const leave = useCallback(() => {
    mayLeave.current = true
    navigate({ markup: '' }, 'replace')
  }, [])
  const leaveSaved = useCallback((hasMarks: boolean) => {
    if (wasDeleted()) toast({ title: 'This item was deleted for good' })
    else if (isGone) tellBinned({ toast, update, dismiss }, id, hasMarks ? 'Moved to the bin with your marks' : 'This item was moved to the bin')
    leave()
  }, [dismiss, id, isGone, leave, toast, update, wasDeleted])
  useEffect(() => {
    if (!isGone) return
    const hasMarks = isUnsavedNow()
    void save().then(() => leaveSaved(hasMarks), () => undefined)
  }, [isGone, isUnsavedNow, leaveSaved, save])
  const done = useCallback(async () => {
    if (isFinishing.current) return
    isFinishing.current = true
    try {
      const hadMore = isUnsavedNow()
      await save()
      if (isNew && (hadMore || hasSaved)) await window.crumbs.replaceCopied(id, page).catch(error => toast({ type: 'error', title: 'Saved, but not copied', description: problemText(error) }))
      leaveSaved(hadMore)
    } catch {
      root.current?.focus({ preventScroll: true })
    } finally {
      isFinishing.current = false
    }
  }, [hasSaved, id, isNew, isUnsavedNow, leaveSaved, page, save, toast])
  const copy = useCallback(async (withComments: boolean) => {
    const isSaved = await save().then(() => true, () => false)
    if (!isSaved) return
    try {
      const item = await window.crumbs.get(id)
      if (!item) throw new Error('This item no longer exists.')
      if (withComments) await copyWithComments(page ? item.pages[page - 1].image : item.image, item.comments.filter(comment => comment.page === page))
      else await window.crumbs.copyItem(id, page)
      setCopied(true)
    } catch (error) {
      toast({ type: 'error', title: 'Could not copy that', description: problemText(error) })
    }
  }, [id, page, save, toast])
  const goTo = (next: number) => void save().then(() => onPage(next), () => undefined)

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || isSaving || overlayOpen()) return
    const command = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    const act = (run: () => void) => {
      event.preventDefault()
      run()
    }
    if (command && key === 'enter') return act(() => void done())
    if (isEditable(event.target)) {
      if (key === 'escape') act(() => {
        (event.target as HTMLElement).blur()
        root.current?.focus({ preventScroll: true })
      })
      return
    }
    if (event.altKey) return
    if (command) {
      if (key === 'z') act(event.shiftKey ? redo : undo)
      else if (key === 'y') act(redo)
      else if (key === 'c' && !String(getSelection())) act(() => void copy(false))
      else if (key === '=' || key === '+') act(() => camera.zoomBy(1.25))
      else if (key === '-') act(() => camera.zoomBy(0.8))
      else if (key === '0') act(camera.fit)
      return
    }
    const isOnButton = !!(event.target as Element).closest?.('button')
    if (event.code === 'Space' && !isOnButton) return act(() => setPanning(true))
    if (key === 'escape') return act(() => {
      if (stopGesture.current()) return
      if (selected) setSelectedId('')
      else leaveOrAsk()
    })
    if (selected && (key === 'backspace' || key === 'delete')) return act(() => remove(selected.id))
    if (selected && key === 'enter' && !isOnButton) return act(() => edit(selected))
    if (selected && key.startsWith('arrow')) return act(() => {
      const step = event.shiftKey ? BIG_STEP_PX : STEP_PX
      const [dx, dy] = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key]!
      replace(moved(selected, dx, dy, size), `nudge:${selected.id}`)
    })
    const wantedTool = tools.find(entry => entry.key === key)
    if (wantedTool) return act(() => chooseTool(wantedTool.tool))
    const wantedColor = (['red', 'yellow', 'blue', 'black'] as const)[Number(key) - 1]
    if (wantedColor) act(() => chooseColor(wantedColor))
  }
  const leaveOrAsk = () => { if (isUnsavedNow()) setAsking(true); else leave() }

  const latestKey = useRef(onKey)
  latestKey.current = onKey
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => latestKey.current(event)
    const onKeyUp = (event: KeyboardEvent) => { if (event.code === 'Space') setPanning(false) }
    const onBlur = () => setPanning(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const showMore = (anchor: Element) => showMenu(anchor, [
    ...(commentsIn(marks, page, size).length ? [{ label: 'Copy with comments', onSelect: () => void copy(true) }] : []),
    { label: 'Remove all marks', destructive: true, disabled: !marks.length, onSelect: () => { change(() => []); setSelectedId('') } }
  ])

  return <div ref={root} className={styles.editor} tabIndex={-1} data-saving={isSaving || undefined}>
    <Toolbar tool={tool} color={selected?.color ?? nextColor} colorOf={colorOf} canUndo={canUndo} canRedo={canRedo} isSaving={isSaving} isCopied={isCopied}
      onTool={chooseTool} onColor={chooseColor} onBack={leaveOrAsk} onUndo={undo} onRedo={redo} onCopy={() => void copy(false)} onMore={showMore} onDone={() => void done()} />
    <div className={styles.body} inert={isSaving}>
      <div className={styles.middle}>
        <Canvas stage={stage} image={image.src} size={size} marks={marks} tool={tool} color={nextColor} style={style} selectedId={selectedId} typingId={typingId} camera={camera} isPanning={isPanning}
          stopGesture={stopGesture} onSelect={setSelectedId} onAdd={add} onReplace={replace} onEdit={edit} onWrite={mark => replace(mark, `text:${mark.id}`)} onWritten={endWriting} />
        {pages.length > 0 && <div className={styles.pages} role="group" aria-label="Pages">
          {pages.map((entry, index) => <button key={index} type="button" aria-label={`Page ${index + 1}`} aria-pressed={index === page} onClick={() => { if (index !== page) goTo(index) }}>
            <img src={entry.thumb} alt="" draggable={false} />
          </button>)}
        </div>}
        <div className={styles.zoom} role="group" aria-label="Zoom">
          <Button variant="ghost" size="sm" iconOnly aria-label="Zoom out" onClick={() => camera.zoomBy(0.8)}><Icon icon={MinusSignIcon} /></Button>
          <Tooltip content="Fit the picture"><button type="button" className={styles.percent} onClick={camera.fit}>{Math.round(camera.camera.z * devicePixelRatio * 100)}%</button></Tooltip>
          <Button variant="ghost" size="sm" iconOnly aria-label="Zoom in" onClick={() => camera.zoomBy(1.25)}><Icon icon={Add01Icon} /></Button>
        </div>
      </div>
      {(comments.length > 0 || tool === 'comment') && <Comments comments={comments} selectedId={selectedId} wanted={wanted} onSelect={setSelectedId}
        onWrite={(written, text) => change(before => before.map(mark => mark.id === written && mark.kind === 'comment' ? { ...mark, text } : mark), `comment:${written}`)} onDelete={remove} />}
    </div>
    <Dialog open={isAsking} onOpenChange={setAsking}>
      <DialogContent title="Save your marks?" className={styles.ask}>
        <div className={styles.answers}>
          <Button variant="ghost" onClick={() => setAsking(false)}>Keep editing</Button>
          <Button variant="danger" onClick={() => { setAsking(false); leave() }}>Discard</Button>
          <Button autoFocus onClick={() => { setAsking(false); void done() }}>Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
}
