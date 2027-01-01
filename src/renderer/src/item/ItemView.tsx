import { dragPictureOut } from '@/app/incoming'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Item, Page } from '@shared/types'
import { animate, useReducedMotion } from 'motion/react'
import { Alert02Icon, ArrowLeft01Icon, ArrowRight01Icon, Copy01Icon, Delete02Icon, FolderAddIcon, FullScreenIcon, LinkSquare02Icon, Message01Icon, MoreHorizontalIcon, PencilIcon, SentIcon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { InlineEdit } from '@/components/arc/inline-edit/inline-edit'
import { motionTokensV2 as motionTokens } from '@/components/arc/lib/motion-tokens'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { Switch } from '@/components/arc/switch/switch'
import { Textarea } from '@/components/arc/textarea/textarea'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText, useAgentPicker, useBin } from '@/app/actions'
import { useBoardPicker } from '@/app/pickers'
import { itemSequence, morph } from '@/app/morph'
import { useAppData } from '@/app/data'
import { navigate, styleRoute, useRoute } from '@/app/route'
import { DelayedSave, keepUntilSaved } from '@/app/unsaved'
import { ServiceLogo, musicServiceOf } from '@/ui/brand'
import { fileKind, sizeText } from '@/ui/format'
import { isEditable, overlayOpen } from '@/ui/keys'
import { Waveform } from '@/ui/Waveform'
import { useMenu } from '@/ui/menu'
import { fadesInto } from '@/library/layout'
import { WrittenComments } from '@/markup/Comments'
import { copyWithComments } from '@/markup/draw'
import { MarkupView } from '@/markup/MarkupView'
import { ComponentDetail } from './ComponentDetail'
import { FullView } from './FullView'
import { HideNotice } from './HideNotice'
import { TakenOff } from './TakenWords'
import { Palette } from './Palette'
import { SoundPlayer, VideoPlayer } from './Players'
import { Tags } from './Tags'
import { askAbout } from '@/chat/ask'
import styles from './ItemView.module.css'

function useItem(id: string) {
  const [state, setState] = useState<{ id: string; item: Item | null; missing: boolean }>({ id, item: null, missing: false })
  useEffect(() => {
    let current = true
    const load = () => void window.crumbs.get(id).then(item => { if (current) setState(last => ({ id, item: item ?? (last.id === id ? last.item : null), missing: !item })) })
    load()
    const stop = window.crumbs.onLibraryChange(load)
    return () => { current = false; stop() }
  }, [id])
  return state
}

function CopyButton({ copy }: { copy(): Promise<void> }) {
  const [copied, setCopied] = useState(false)
  const { toast } = useToastStack()
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_SHOWN_MS)
    return () => clearTimeout(timer)
  }, [copied])
  return <Tooltip content={copied ? 'Copied' : 'Copy'}>
    <Button variant="ghost" size="sm" iconOnly aria-label={copied ? 'Copied' : 'Copy'} onClick={() => void copy().then(() => setCopied(true), error => toast({ type: 'error', title: 'Could not copy that', description: problemText(error) }))}>
      <Icon icon={copied ? Tick02Icon : Copy01Icon} />
    </Button>
  </Tooltip>
}

function tileOf(id: string) {
  return document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
}

const COPIED_SHOWN_MS = 1600

export function ItemView({ id }: { id: string }) {
  const { item, missing } = useItem(id)
  const reduced = useReducedMotion()
  const { toast } = useToastStack()
  const bin = useBin()
  const pickBoard = useBoardPicker()
  const pickAgent = useAgentPicker()
  const showMenu = useMenu()
  const { styles: looks } = useAppData()
  const [pageIndex, setPageIndex] = useState(0)
  const [isFull, setIsFull] = useState(false)
  const root = useRef<HTMLElement>(null)
  const picture = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const wasMarking = useRef(false)
  const markedHere = useRef('')
  const { markup } = useRoute()
  const [origin] = useState(() => morph.take(id))
  const entered = useRef(false)
  const [similar, setSimilar] = useState<Item[]>([])
  const [note, setNote] = useState<{ id: string; text: string } | null>(null)
  const storedNote = useRef({ id: '', text: '' })
  const [noteSave] = useState(() => new DelayedSave(500))
  const isPicture = !!item?.image && item.type !== 'sound' && !(item.type === 'video' && item.media)
  const hasFile = isPicture || !!item?.media
  const canMarkUp = item?.type === 'image' || item?.type === 'component'
  const previous = itemSequence.neighbour(id, -1), next = itemSequence.neighbour(id, 1)
  const failed = useCallback((error: unknown) => toast({ type: 'error', title: 'Could not save your change', description: problemText(error) }), [toast])

  useEffect(() => { setPageIndex(0) }, [id])
  useEffect(() => { if (item && !isPicture) setIsFull(false) }, [item, isPicture])
  useEffect(() => {
    if (wasMarking.current && !markup) back.current?.focus({ preventScroll: true })
    wasMarking.current = !!markup
  }, [markup])

  useEffect(() => {
    let current = true
    setSimilar([])
    void window.crumbs.similar(id, 6).then(found => { if (current) setSimilar(found) })
    return () => { current = false }
  }, [id])

  useEffect(() => {
    if (!item) return
    const known = storedNote.current
    storedNote.current = { id: item.id, text: item.note }
    if (known.id !== item.id) setNote(storedNote.current)
    else if (known.text !== item.note) takeNote(known.text, item.note)
  }, [item])

  useEffect(() => () => noteSave.finish(), [id, noteSave])

  const writeNote = (text: string) => {
    setNote({ id, text })
    noteSave.later(() => window.crumbs.update(id, { note: text }).then(
      saved => { if (storedNote.current.id === id) storedNote.current = { id, text: saved.note } },
      error => { failed(error); throw error }
    ))
  }

  const takeNote = useEffectEvent((before: string, now: string) => {
    const written = note?.id === id ? note.text : before
    if (written === before) return setNote({ id, text: now })
    const added = now.endsWith(before) ? now.slice(0, now.length - before.length).trim() : ''
    if (added && !written.includes(added)) writeNote(`${added}\n\n${written}`)
  })

  useLayoutEffect(() => {
    const node = picture.current
    if (!item || !node || entered.current) return
    entered.current = true
    back.current?.focus({ preventScroll: true })
    if (!origin || reduced) return
    const final = node.getBoundingClientRect()
    if (!final.width) return
    const scale = origin.width / final.width
    animate(node, {
      x: [origin.left + origin.width / 2 - (final.left + final.width / 2), 0],
      y: [origin.top + origin.height / 2 - (final.top + final.height / 2), 0],
      scale: [scale, 1]
    }, { type: 'spring', visualDuration: 0.3, bounce: 0 })
  }, [item, origin, reduced])

  const close = useCallback(() => {
    const done = () => {
      navigate({ item: '' })
      requestAnimationFrame(() => tileOf(id)?.querySelector('button')?.focus({ preventScroll: true }))
    }
    const node = picture.current, target = tileOf(id)?.querySelector('img')?.getBoundingClientRect()
    if (reduced || !node || !root.current || root.current.dataset.closing !== undefined) return done()
    root.current.dataset.closing = ''
    if (!target) return void setTimeout(done, motionTokens.duration.exit * 1000)
    const now = node.getBoundingClientRect()
    animate(node, {
      x: target.left + target.width / 2 - (now.left + now.width / 2),
      y: target.top + target.height / 2 - (now.top + now.height / 2),
      scale: target.width / now.width
    }, { type: 'spring', visualDuration: 0.22, bounce: 0 })
    setTimeout(done, 240)
  }, [id, reduced])


  const words = item?.type === 'note' ? item.note : item?.type === 'link' ? item.url : ''

  const go = useCallback((to: string | null) => { if (to) navigate({ item: to }, 'replace') }, [])

  const moveToBin = useCallback(() => {
    void noteSave.now()
    bin([id])
    if (next ?? previous) go(next ?? previous)
    else navigate({ item: '' })
  }, [bin, go, id, next, noteSave, previous])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (markup || event.defaultPrevented || overlayOpen()) return
      if (isEditable(event.target)) {
        if (event.key === 'Escape') (event.target as HTMLElement).blur()
        return
      }
      if (document.fullscreenElement) {
        if (event.key === 'Escape') void document.exitFullscreen()
        return
      }
      if (event.key === 'Escape') close()
      else if (event.key === 'f' && isPicture && !event.metaKey && !event.ctrlKey) setIsFull(true)
      else if (event.key === 'm' && canMarkUp && !event.metaKey && !event.ctrlKey) navigate({ markup: 'saved' })
      else if (event.key === 'ArrowLeft') go(previous)
      else if (event.key === 'ArrowRight') go(next)
      else if (event.key === 'Backspace' || event.key === 'Delete') moveToBin()
      else if (event.key === 'c' && (event.metaKey || event.ctrlKey) && hasFile && !String(getSelection())) void window.crumbs.copyItem(id, pageIndex)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canMarkUp, close, go, hasFile, id, isPicture, markup, moveToBin, next, pageIndex, previous])

  const isMarking = !!markup && item?.id === id
  useEffect(() => {
    if (!isMarking) return
    markedHere.current = id
    void window.crumbs.startMarking(id)
    return () => void window.crumbs.finishMarking(id)
  }, [isMarking, id])
  useEffect(() => { if (missing && !isMarking) navigate({ item: '', markup: '' }, 'replace') }, [missing, isMarking])

  const service = item?.type === 'music' ? musicServiceOf(item.url, item.source) : null
  const pages: Page[] = item && item.pages.length ? [{ image: item.image, thumb: item.thumb, width: item.width, height: item.height }, ...item.pages] : []
  const page = pages[Math.min(pageIndex, pages.length - 1)]
  const comments = item?.comments.filter(comment => comment.page === pageIndex) ?? []
  const ratio = page ? page.width / page.height : item && item.width > 0 ? item.width / item.height : 16 / 9
  const inStyles = item ? looks.filter(style => item.styleIds.includes(style.id)) : []
  const fileProblem = (error: unknown) => toast({ type: 'error', title: 'Could not open that', description: problemText(error) })
  const openFile = (target: Item) => void window.crumbs.openFile(target.id, pageIndex).then(
    how => { if (how === 'shown-in-folder') toast({ title: 'Shown in its folder', description: 'Crumbs does not open this kind of file itself.' }) }, fileProblem)
  const showInFolder = (target: Item) => void window.crumbs.showInFolder(target.id, pageIndex).catch(fileProblem)
  const copyPicture = (target: Item) => (event: React.MouseEvent) => {
    event.preventDefault()
    showMenu({ x: event.clientX, y: event.clientY }, [{ label: 'Copy picture', onSelect: () => void window.crumbs.copyItem(target.id, pageIndex) }])
  }

  return <section ref={root} className={styles.view} role="dialog" aria-label={item?.title || 'Saved item'}>
    <div className={styles.backdrop} />
    <div className={styles.stage} inert={!!markup}>
      <header className={styles.top} data-drag>
        <Button ref={back} variant="ghost" size="sm" onClick={close}><Icon icon={ArrowLeft01Icon} />Back</Button>
        <span className={styles.steps}>
          {isPicture && <Tooltip content="Full size"><Button variant="ghost" size="sm" iconOnly aria-label="Full size" onClick={() => setIsFull(true)}><Icon icon={FullScreenIcon} /></Button></Tooltip>}
          {canMarkUp && <Tooltip content={<span className={styles.hint}>Mark up<Kbd keys="m" size="sm" /></span>}><Button variant="ghost" size="sm" iconOnly aria-label="Mark up" onClick={() => navigate({ markup: 'saved' })}><Icon icon={PencilIcon} /></Button></Tooltip>}
          {item && (hasFile || words) && <CopyButton key={item.id} copy={() => hasFile ? window.crumbs.copyItem(item.id, pageIndex) : navigator.clipboard.writeText(words)} />}
          {item && item.type !== 'file' && (item.media || item.image) && <Tooltip content="More"><Button variant="ghost" size="sm" iconOnly aria-label="More" onClick={event => showMenu(event.currentTarget, [
            { label: 'Open', onSelect: () => openFile(item) },
            { label: 'Show in folder', onSelect: () => showInFolder(item) }
          ])}><Icon icon={MoreHorizontalIcon} /></Button></Tooltip>}
          <Tooltip content="Move to bin"><Button variant="ghost" size="sm" iconOnly aria-label="Move to bin" onClick={moveToBin}><Icon icon={Delete02Icon} /></Button></Tooltip>
          <Tooltip content="Previous"><Button variant="ghost" size="sm" iconOnly aria-label="Previous" disabled={!previous} onClick={() => go(previous)}><Icon icon={ArrowLeft01Icon} /></Button></Tooltip>
          <Tooltip content="Next"><Button variant="ghost" size="sm" iconOnly aria-label="Next" disabled={!next} onClick={() => go(next)}><Icon icon={ArrowRight01Icon} /></Button></Tooltip>
        </span>
      </header>
      <div className={styles.frame}>
        {item && (item.type === 'video' && item.media
          ? <VideoPlayer ref={picture as React.RefObject<HTMLDivElement>} key={item.id} item={item} ratio={ratio} />
          : item.type === 'sound'
            ? <SoundPlayer ref={picture as React.RefObject<HTMLDivElement>} key={item.id} item={item} />
            : item.image
              ? <img ref={picture as React.RefObject<HTMLImageElement>} key={item.id} className={styles.picture} src={page?.image ?? item.image} alt={item.title} data-fades={fadesInto(item.colorsByDominance[0])}
                style={{ '--ratio': ratio, '--widest': `${(page?.width ?? item.width) * 2}px`, backgroundColor: item.colorsByDominance[0] } as CSSProperties}
                onClick={() => setIsFull(true)} draggable onDragStart={event => { event.preventDefault(); dragPictureOut(item.id, pageIndex) }} onContextMenu={copyPicture(item)} />
              : item.type === 'note'
                ? <textarea ref={picture as React.RefObject<HTMLTextAreaElement>} key={item.id} className={styles.words} aria-label="Note" value={note?.id === item.id ? note.text : item.note}
                  onChange={event => writeNote(event.target.value)} />
                : item.type === 'file'
                  ? <div ref={picture as React.RefObject<HTMLDivElement>} key={item.id} className={styles.file} draggable={!!item.media}
                    onDragStart={event => { event.dataTransfer.setData('DownloadURL', `${item.mime || 'application/octet-stream'}:${item.fileName}:${item.media}`); event.dataTransfer.effectAllowed = 'copy' }}>
                    <p>{item.fileName || item.title}</p>
                    <span>{fileKind(item)}</span>
                    {item.sizeBytes > 0 && <span>{sizeText(item.sizeBytes)}</span>}
                  </div>
                  : <p ref={picture as React.RefObject<HTMLParagraphElement>} key={item.id} className={styles.words}>{item.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') || item.title}</p>)}
      </div>
      {pages.length > 0 && <div className={styles.pages} role="group" aria-label="Pages">
        {pages.map((entry, index) => <button key={entry.image} type="button" aria-label={`Page ${index + 1}`} aria-pressed={entry === page} onClick={() => setPageIndex(index)}>
          <img src={entry.thumb} alt="" draggable={false} />
        </button>)}
      </div>}
    </div>
    <ScrollArea inert={!!markup} className={styles.panel} viewportClassName={styles.details} fade={24}>
      {item && <>
        {item.hideNotice && !markup && <HideNotice item={item} notice={item.hideNotice} />}
        <TakenOff ownerId={item.id} />
        <div data-words="title"><InlineEdit key={item.id} as="h1" variant="title" multiline label="Title" value={item.title} placeholder="Add a title" className={styles.title}
          onSave={title => window.crumbs.update(item.id, { title }).catch(error => { failed(error); throw error })} /></div>
        {item.artist && <p className={styles.source}>{item.artist}</p>}

        <div className={styles.actions}>
          {item.url && <span data-words="link"><Button variant="secondary" size="sm" onClick={() => void window.crumbs.openUrl(item.url)}>
            {service ? <ServiceLogo service={service} /> : <Icon icon={LinkSquare02Icon} />}{item.source ? `Open ${service ? 'in' : 'on'} ${item.source}` : 'Open original page'}
          </Button></span>}
          <Button variant="secondary" size="sm" onClick={event => pickBoard([item], event.currentTarget)}><Icon icon={FolderAddIcon} />Add to board</Button>
          {!item.isPrivate && <Button variant="secondary" size="sm" onClick={() => askAbout({ items: [item] })}><Icon icon={Message01Icon} />Ask about this</Button>}
          {!item.isPrivate && <Button variant="secondary" size="sm" onClick={event => void pickAgent([item.id], event.currentTarget)}><Icon icon={SentIcon} />Send to agent</Button>}
          {item.type === 'file' && item.mime.startsWith('text/') && item.media && <Button variant="secondary" size="sm"
            onClick={() => void fetch(item.media).then(reply => reply.text()).then(text => navigator.clipboard.writeText(text)).then(() => toast({ title: 'Copied' }), error => toast({ type: 'error', title: 'Could not copy this file', description: problemText(error) }))}>
            <Icon icon={Copy01Icon} />Copy text
          </Button>}
          {item.type === 'file' && <>
            <Button variant="secondary" size="sm" onClick={() => openFile(item)}>Open</Button>
            <Button variant="secondary" size="sm" onClick={() => showInFolder(item)}>Show in folder</Button>
          </>}
        </div>

        <Tooltip content="Never sent to AI" side="left">
          <Switch label="Keep private" className={styles.private} checked={item.isPrivate} onCheckedChange={isPrivate => void window.crumbs.update(item.id, { isPrivate }).catch(failed)} />
        </Tooltip>

        {item.ai === 'failed' && <div className={styles.problem} role="alert">
          <Icon icon={Alert02Icon} />
          <p>{item.aiError || 'Crumbs could not read this.'}</p>
          <span className={styles.fixes}>
            <Button variant="secondary" size="sm" onClick={() => void window.crumbs.retryAi(item.id)}>Try again</Button>
            <Button variant="ghost" size="sm" onClick={() => navigate({ settings: true })}>Open settings</Button>
          </span>
        </div>}
        {item.isBeingMarked && !markup && markedHere.current !== id && <div className={styles.unfinished}>
          <p>You did not finish marking this up, so AI and agents cannot see it yet.</p>
          <span className={styles.fixes}>
            <Button variant="secondary" size="sm" onClick={() => navigate({ markup: 'saved' })}>Finish marking up</Button>
            <Button variant="ghost" size="sm" onClick={() => void window.crumbs.finishMarking(item.id)}>Share as it is</Button>
          </span>
        </div>}
        {item.ai === 'pending' && !item.isBeingMarked && <p className={styles.reading}>Reading this now. The title, tags and summary appear here when it is done.</p>}
        {item.aiSummary && <p className={styles.summary}>{item.aiSummary}</p>}

        {(item.type !== 'note' || !!item.image) && <div data-words="note"><Textarea label="Note" rows={3} className={styles.note} value={note?.id === item.id ? note.text : item.note} placeholder="Why did you save this?"
          onChange={event => writeNote(event.target.value)} /></div>}

        {comments.length > 0 && <section className={styles.block}>
          <h2>Comments</h2>
          <WrittenComments comments={comments} />
          <Button variant="secondary" size="sm" className={styles.copyComments} onClick={() => void copyWithComments(item.id, page?.image ?? item.image, comments)
            .then(() => toast({ title: 'Copied' }), error => toast({ type: 'error', title: 'Could not copy that', description: problemText(error) }))}><Icon icon={Copy01Icon} />Copy with comments</Button>
        </section>}

        <div data-words="tags"><Tags tags={item.tags} onChange={tagChange => void keepUntilSaved(window.crumbs.update(item.id, { tagChange })).catch(failed)} /></div>

        {item.component
          ? <ComponentDetail component={item.component} colours={item.colorsByDominance.length > 0 && <Palette colors={item.colorsByDominance} />} />
          : item.colorsByDominance.length > 0 && <Palette colors={item.colorsByDominance} />}
        {item.type === 'component' && item.hidesPart && <p className={styles.reading}>The code is off while part of the picture is hidden.</p>}

        {inStyles.length > 0 && <section className={styles.block}>
          <h2>Styles</h2>
          <div className={styles.tags}>{inStyles.map(style => <button key={style.id} type="button" className={styles.chip} onClick={() => navigate({ ...styleRoute(style.id), settings: false })}>{style.name}</button>)}</div>
        </section>}

        {item.soundWords.length > 0 && <section className={styles.block}>
          <h2>Sounds like</h2>
          <p>{item.soundWords.join(', ')}</p>
        </section>}

        {similar.length > 0 && <section className={styles.block}>
          <h2>Similar</h2>
          <div className={styles.similar}>
            {similar.map(other => <button key={other.id} type="button" aria-label={other.title} onClick={() => navigate({ item: other.id }, 'replace')}>
              {other.thumb ? <img src={other.thumb} alt="" loading="lazy" draggable={false} style={{ backgroundColor: other.colorsByDominance[0] }} />
                : other.type === 'sound' ? <Waveform bars={other.waveform} className={styles.miniWave} /> : <span>{other.title}</span>}
            </button>)}
          </div>
        </section>}

        {item.readableText && <details className={styles.readable}>
          <summary>{item.type === 'sound' ? 'Words spoken' : item.type === 'video' ? 'Words in the video' : 'Text from the page'}</summary>
          <p>{item.readableText}</p>
        </details>}

      </>}
    </ScrollArea>
    {isMarking && <MarkupView key={`${id}:${pageIndex}`} id={id} isGone={missing} pages={pages} page={pageIndex} isNew={markup === 'new'} onPage={setPageIndex} />}
    {isFull && isPicture && item && <FullView image={page?.image ?? item.image} title={item.title} onClose={() => setIsFull(false)} onStep={by => go(by > 0 ? next : previous)} />}
  </section>
}
