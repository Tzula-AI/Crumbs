import { dragPictureOut } from '@/app/incoming'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Item } from '@shared/types'
import { animate, useReducedMotion } from 'motion/react'
import { Alert02Icon, ArrowLeft01Icon, ArrowRight01Icon, Delete02Icon, FolderAddIcon, LinkSquare02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { InlineEdit } from '@/components/arc/inline-edit/inline-edit'
import { motionTokensV2 as motionTokens } from '@/components/arc/lib/motion-tokens'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { Textarea } from '@/components/arc/textarea/textarea'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText, useBin, useBoardPicker } from '@/app/actions'
import { itemSequence, morph } from '@/app/morph'
import { navigate } from '@/app/route'
import { tileKind } from '@/library/layout'
import { ServiceLogo, musicServiceOf } from '@/ui/brand'
import { isEditable, overlayOpen } from '@/ui/keys'
import { useMenu } from '@/ui/menu'
import { Palette } from './Palette'
import { Tags } from './Tags'
import styles from './ItemView.module.css'

function useItem(id: string) {
  const [state, setState] = useState<{ id: string; item: Item | null; missing: boolean }>({ id, item: null, missing: false })
  useEffect(() => {
    let current = true
    const load = () => void window.crumbs.get(id).then(item => { if (current) setState({ id, item, missing: !item }) })
    load()
    const stop = window.crumbs.onLibraryChange(load)
    return () => { current = false; stop() }
  }, [id])
  return state
}

function tileOf(id: string) {
  return document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
}

export function ItemView({ id }: { id: string }) {
  const { item, missing } = useItem(id)
  const reduced = useReducedMotion()
  const { toast } = useToastStack()
  const bin = useBin()
  const pickBoard = useBoardPicker()
  const showMenu = useMenu()
  const root = useRef<HTMLElement>(null)
  const picture = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const [origin] = useState(() => morph.take(id))
  const entered = useRef(false)
  const [similar, setSimilar] = useState<Item[]>([])
  const [note, setNote] = useState<{ id: string; text: string } | null>(null)
  const previous = itemSequence.neighbour(id, -1), next = itemSequence.neighbour(id, 1)
  const failed = useCallback((error: unknown) => toast({ type: 'error', title: 'Could not save your change', description: problemText(error) }), [toast])

  useEffect(() => {
    let current = true
    setSimilar([])
    void window.crumbs.similar(id, 6).then(found => { if (current) setSimilar(found) })
    return () => { current = false }
  }, [id])

  useEffect(() => {
    if (item && note?.id !== item.id) setNote({ id: item.id, text: item.note })
  }, [item, note])

  useEffect(() => {
    if (!note || !item || note.id !== item.id || note.text === item.note) return
    const timer = setTimeout(() => void window.crumbs.update(note.id, { note: note.text }).catch(failed), 500)
    return () => clearTimeout(timer)
  }, [note, item, failed])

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

  const go = useCallback((to: string | null) => { if (to) navigate({ item: to }, 'replace') }, [])

  const moveToBin = useCallback(() => {
    bin([id])
    if (next ?? previous) go(next ?? previous)
    else navigate({ item: '' })
  }, [bin, go, id, next, previous])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || overlayOpen()) return
      if (isEditable(event.target)) {
        if (event.key === 'Escape') (event.target as HTMLElement).blur()
        return
      }
      if (event.key === 'Escape') close()
      else if (event.key === 'ArrowLeft') go(previous)
      else if (event.key === 'ArrowRight') go(next)
      else if (event.key === 'Backspace' || event.key === 'Delete') moveToBin()
      else if (event.key === 'c' && (event.metaKey || event.ctrlKey) && item?.image && !String(getSelection())) void window.crumbs.copyImage(id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, go, id, item?.image, moveToBin, next, previous])

  useEffect(() => { if (missing) navigate({ item: '' }, 'replace') }, [missing])

  const kind = item ? tileKind(item) : 'picture'
  const service = item?.type === 'music' ? musicServiceOf(item.url, item.source) : null
  const ratio = item && item.width > 0 ? item.width / item.height : 1

  return <section ref={root} className={styles.view} role="dialog" aria-label={item?.title || 'Saved item'}>
    <div className={styles.backdrop} />
    <div className={styles.stage}>
      <header className={styles.top} data-drag>
        <Button ref={back} variant="ghost" size="sm" onClick={close}><Icon icon={ArrowLeft01Icon} />Back</Button>
        <span className={styles.steps}>
          <Tooltip content="Move to bin"><Button variant="ghost" size="sm" iconOnly aria-label="Move to bin" onClick={moveToBin}><Icon icon={Delete02Icon} /></Button></Tooltip>
          <Tooltip content="Previous"><Button variant="ghost" size="sm" iconOnly aria-label="Previous" disabled={!previous} onClick={() => go(previous)}><Icon icon={ArrowLeft01Icon} /></Button></Tooltip>
          <Tooltip content="Next"><Button variant="ghost" size="sm" iconOnly aria-label="Next" disabled={!next} onClick={() => go(next)}><Icon icon={ArrowRight01Icon} /></Button></Tooltip>
        </span>
      </header>
      <div className={styles.frame}>
        {item && (item.image
          ? <img ref={picture as React.RefObject<HTMLImageElement>} key={item.id} className={styles.picture} src={item.image} alt={item.title} style={{ '--ratio': ratio, backgroundColor: item.colorsByDominance[0] } as CSSProperties}
            draggable onDragStart={event => { event.preventDefault(); dragPictureOut(item.id) }}
            onContextMenu={event => { event.preventDefault(); showMenu({ x: event.clientX, y: event.clientY }, [{ label: 'Copy picture', onSelect: () => void window.crumbs.copyImage(item.id) }]) }} />
          : kind === 'note'
            ? <textarea ref={picture as React.RefObject<HTMLTextAreaElement>} key={item.id} className={styles.words} aria-label="Note" value={note?.id === item.id ? note.text : item.note}
              onChange={event => setNote({ id: item.id, text: event.target.value })} />
            : <p ref={picture as React.RefObject<HTMLParagraphElement>} key={item.id} className={styles.words}>{item.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') || item.title}</p>)}
      </div>
    </div>
    <ScrollArea className={styles.panel} viewportClassName={styles.details} fade={24}>
      {item && <>
        <InlineEdit key={item.id} as="h1" variant="title" multiline label="Title" value={item.title} placeholder="Add a title" className={styles.title}
          onSave={title => window.crumbs.update(item.id, { title }).catch(error => { failed(error); throw error })} />
        {item.artist && <p className={styles.source}>{item.artist}</p>}

        <div className={styles.actions}>
          {item.url && <Button variant="secondary" size="sm" onClick={() => void window.crumbs.openUrl(item.url)}>
            {service ? <ServiceLogo service={service} /> : <Icon icon={LinkSquare02Icon} />}{item.source ? `Open ${service ? 'in' : 'on'} ${item.source}` : 'Open original page'}
          </Button>}
          <Button variant="secondary" size="sm" onClick={event => pickBoard([item], event.currentTarget)}><Icon icon={FolderAddIcon} />Add to board</Button>
        </div>

        {item.ai === 'failed' && <div className={styles.problem} role="alert">
          <Icon icon={Alert02Icon} />
          <p>{item.aiError || 'Crumbs could not read this.'}</p>
          <Button variant="secondary" size="sm" onClick={() => void window.crumbs.retryAi(item.id)}>Try again</Button>
        </div>}
        {item.ai === 'pending' && <p className={styles.reading}>Reading this now. The title, tags and summary appear here when it is done.</p>}
        {item.aiSummary && <p className={styles.summary}>{item.aiSummary}</p>}

        {kind !== 'note' && <Textarea label="Note" rows={3} className={styles.note} value={note?.id === item.id ? note.text : item.note} placeholder="Why did you save this?"
          onChange={event => setNote({ id: item.id, text: event.target.value })} />}

        <Tags tags={item.tags} onChange={tags => void window.crumbs.update(item.id, { tags }).catch(failed)} />

        {item.colorsByDominance.length > 0 && <Palette colors={item.colorsByDominance} />}

        {similar.length > 0 && <section className={styles.block}>
          <h2>Similar</h2>
          <div className={styles.similar}>
            {similar.map(other => <button key={other.id} type="button" aria-label={other.title} onClick={() => navigate({ item: other.id }, 'replace')}>
              {other.thumb ? <img src={other.thumb} alt="" loading="lazy" draggable={false} style={{ backgroundColor: other.colorsByDominance[0] }} /> : <span>{other.title}</span>}
            </button>)}
          </div>
        </section>}

        {item.readableText && <details className={styles.readable}>
          <summary>Text from the page</summary>
          <p>{item.readableText}</p>
        </details>}
      </>}
    </ScrollArea>
  </section>
}
