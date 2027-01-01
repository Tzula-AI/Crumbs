import { createContext, memo, useContext, useEffect, useRef, useState } from 'react'
import type { DragEvent, MouseEvent } from 'react'
import type { Item } from '@shared/types'
import { Alert02Icon, FolderAddIcon, MusicNote01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { selection, useIsSelected } from '@/app/selection'
import { sound, useSound } from '@/app/sound'
import { ServiceLogo, musicServiceOf } from '@/ui/brand'
import { clock, fileKind } from '@/ui/format'
import { PauseGlyph, PlayGlyph } from '@/ui/glyphs'
import { Waveform } from '@/ui/Waveform'
import { SOUND_WAVE, fadesInto, fitPicture, linkLabel, textLines, tileKind } from './layout'
import type { Box } from './layout'
import styles from './Tile.module.css'

export const ITEM_DRAG_TYPE = 'application/x-crumbs-items'
const PREVIEW_DELAY_MS = 120

export interface TileActions {
  mode: 'open' | 'select' | 'review'
  open(item: Item, picture: Element | null): void
  menu(item: Item, at: { x: number; y: number }): void
  addToBoard(items: Item[], anchor: Element): void
  retry(item: Item): void
}

export const TileActionsContext = createContext<TileActions | null>(null)

function SoundLine({ item, named }: { item: Item; named: boolean }) {
  return <>{named && <span className={styles.songTitle}>{item.title}</span>}<span className={styles.songArtist}>{clock(item.durationMs)}</span></>
}

function TileContent({ item, width, previewing, named }: { item: Item; width: number; previewing: boolean; named: boolean }) {
  const kind = tileKind(item)
  const tint = item.colorsByDominance[0]
  if (kind === 'picture') {
    const fit = fitPicture(item, width)
    const fades = fadesInto(tint)
    if (fit.fills) return <img className={styles.picture} data-fades={fades} src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} style={{ backgroundColor: tint }} onLoad={event => { event.currentTarget.style.backgroundColor = 'transparent' }} />
    return <span className={styles.surface}>
      <img className={styles.whole} data-fades={fades} src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} style={{ width: fit.pictureW, height: fit.pictureH }} />
    </span>
  }
  if (kind === 'video') return <>
    {item.thumb
      ? <img className={styles.picture} src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} style={{ backgroundColor: tint }} />
      : <span className={styles.blank} />}
    {previewing && <video className={styles.preview} src={item.media} muted loop playsInline autoPlay disablePictureInPicture />}
  </>
  if (kind === 'sound') return <>
    <span className={styles.soundWave} style={{ height: SOUND_WAVE }}><Waveform bars={item.waveform} /></span>
    <span className={styles.soundLine}><SoundLine item={item} named={named} /></span>
  </>
  if (kind === 'music') {
    const service = musicServiceOf(item.url, item.source)
    return <>
      {item.thumb
        ? <img className={styles.artwork} src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} style={{ backgroundColor: tint, height: width }} />
        : <span className={styles.artwork} style={{ height: SOUND_WAVE }}><Icon icon={MusicNote01Icon} size={20} /></span>}
      <span className={styles.song}>
        <span className={styles.songText}><span className={styles.songTitle}>{item.title}</span><span className={styles.songArtist}>{item.artist}</span></span>
        {service && <ServiceLogo service={service} />}
      </span>
    </>
  }
  const clamp = { WebkitLineClamp: textLines(item, width) }
  if (kind === 'note') return <span className={styles.note} style={clamp}>{item.note || item.title}</span>
  return <span className={styles.link}><span className={styles.linkTitle} style={clamp}>{kind === 'link' ? linkLabel(item) : item.title}</span><span className={styles.linkSource}>{kind === 'file' ? fileKind(item) : item.source}</span></span>
}

function SoundTile({ item, named, onOpen }: { item: Item; named: boolean; onOpen(event: MouseEvent<HTMLButtonElement>): void }) {
  const playback = useSound(item.id)
  function onPlay(event: MouseEvent<HTMLButtonElement>) {
    if (event.metaKey || event.ctrlKey || selection.ids().length) selection.toggle(item.id)
    else sound.toggle(item)
  }
  return <>
    <button type="button" className={styles.soundWave} style={{ height: SOUND_WAVE }} aria-label={`${playback.playing ? 'Pause' : 'Play'} ${item.title}`} disabled={!item.media} onClick={onPlay}>
      <span className={styles.soundPlay}><Icon icon={playback.playing ? PauseGlyph : PlayGlyph} size={14} /></span>
      <Waveform bars={item.waveform} progress={playback.id ? playback.progress : undefined} />
    </button>
    <button type="button" className={styles.soundLine} aria-label={`Open ${item.title}`} onClick={onOpen}><SoundLine item={item} named={named} /></button>
  </>
}

function usePreview(enabled: boolean) {
  const [previewing, setPreviewing] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  if (!enabled) return { previewing: false, handlers: {} }
  return {
    previewing,
    handlers: {
      onPointerEnter: () => { if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer.current = window.setTimeout(() => setPreviewing(true), PREVIEW_DELAY_MS) },
      onPointerLeave: () => { window.clearTimeout(timer.current); setPreviewing(false) }
    }
  }
}

export const Tile = memo(function Tile({ item, box, index, named }: { item: Item; box: Box; index: number; named: boolean }) {
  const actions = useContext(TileActionsContext)!
  const selected = useIsSelected(item.id)
  const kind = tileKind(item)
  const choosing = actions.mode !== 'open'
  const preview = usePreview(kind === 'video' && !!item.media && !choosing)

  function onClick(event: MouseEvent<HTMLButtonElement>) {
    if (choosing || event.metaKey || event.ctrlKey || selection.ids().length) selection.toggle(item.id)
    else actions.open(item, event.currentTarget.closest('[data-id]')?.querySelector('img') ?? null)
  }

  function onDragStart(event: DragEvent) {
    if (event.shiftKey) return event.preventDefault()
    const ids = selection.has(item.id) ? selection.ids() : [item.id]
    event.dataTransfer.setData(ITEM_DRAG_TYPE, JSON.stringify(ids))
    event.dataTransfer.effectAllowed = 'copy'
  }

  const label = kind === 'music' && item.artist ? `${item.title} by ${item.artist}` : item.title || (kind === 'note' ? item.note : 'Untitled')
  const pictured = kind === 'picture' || kind === 'video'

  return <div className={styles.tile} data-index={index} data-id={item.id} data-kind={kind} data-mode={actions.mode} data-selected={selected || undefined}
    data-left={(actions.mode === 'review' && !selected) || undefined} data-pages={item.pages.length > 0 || undefined}
    style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
    draggable={!choosing} onDragStart={choosing ? undefined : onDragStart} {...preview.handlers}
    onContextMenu={choosing ? undefined : event => { event.preventDefault(); actions.menu(item, { x: event.clientX, y: event.clientY }) }}>
    {kind === 'sound' && !choosing
      ? <SoundTile item={item} named={named} onOpen={onClick} />
      : <button type="button" className={styles.open} aria-label={label} aria-pressed={choosing ? selected : undefined} onClick={onClick}>
        <TileContent item={item} width={box.w} previewing={preview.previewing} named={named} />
      </button>}
    {pictured && named && item.title && <span className={styles.caption} aria-hidden="true">{item.title}</span>}
    {kind === 'video' && !preview.previewing && item.ai !== 'pending' && item.ai !== 'failed' && <span className={styles.play} aria-hidden="true"><Icon icon={PlayGlyph} size={14} /></span>}
    {!choosing && (item.isBeingMarked || item.ai === 'pending') && <span className={styles.status}>{item.isBeingMarked ? 'Unfinished' : 'Reading'}</span>}
    {!choosing && item.ai === 'failed' && <button type="button" className={styles.status} data-tone="failed" title={item.aiError} onClick={() => actions.retry(item)}>
      <Icon icon={Alert02Icon} size={14} />Try again
    </button>}
    {choosing
      ? <span className={styles.quick} aria-hidden="true"><span className={styles.quickButton} data-check><Icon icon={Tick02Icon} /></span></span>
      : <span className={styles.quick}>
        <button type="button" className={styles.quickButton} aria-label="Add to board" title="Add to board" onClick={event => actions.addToBoard([item], event.currentTarget)}><Icon icon={FolderAddIcon} /></button>
        <button type="button" className={styles.quickButton} data-check aria-label={selected ? 'Deselect' : 'Select'} title={selected ? 'Deselect' : 'Select'} aria-pressed={selected} onClick={() => selection.toggle(item.id)}><Icon icon={Tick02Icon} /></button>
      </span>}
  </div>
})
