import { memo, useState } from 'react'
import type { Item, Placement } from '@shared/types'
import { Icon } from '@/components/arc/lib/icons'
import { sound, useSound } from '@/app/sound'
import { fadesInto } from '@/library/layout'
import { ServiceLogo, musicServiceOf } from '@/ui/brand'
import { clock } from '@/ui/format'
import { PauseGlyph, PlayGlyph } from '@/ui/glyphs'
import { Waveform } from '@/ui/Waveform'
import styles from './BoardCanvas.module.css'

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const

function SoundPiece({ item }: { item: Item }) {
  const playback = useSound(item.id)
  return <>
    <span className={styles.wave}>
      <button type="button" className={styles.control} aria-label={`${playback.playing ? 'Pause' : 'Play'} ${item.title}`} disabled={!item.media} onClick={() => sound.toggle(item)}><Icon icon={playback.playing ? PauseGlyph : PlayGlyph} /></button>
      <Waveform bars={item.waveform} progress={playback.id ? playback.progress : undefined} />
    </span>
    <span className={styles.line}><span><b>{item.title}</b>{clock(item.durationMs)}</span></span>
  </>
}

function VideoPiece({ item, live }: { item: Item; live: boolean }) {
  const [paused, setPaused] = useState(false)
  const playing = live && !paused
  return <>
    {item.image ? <img src={item.image} alt={item.title} draggable={false} style={{ backgroundColor: item.colorsByDominance[0] }} /> : null}
    {playing && <video src={item.media} muted loop playsInline autoPlay disablePictureInPicture />}
    <button type="button" className={styles.control} aria-label={`${playing ? 'Pause' : 'Play'} ${item.title}`} onClick={() => setPaused(now => !now)}><Icon icon={playing ? PauseGlyph : PlayGlyph} /></button>
  </>
}

function SongPiece({ item }: { item: Item }) {
  const service = musicServiceOf(item.url, item.source)
  return <>
    <img src={item.image} alt="" draggable={false} style={{ backgroundColor: item.colorsByDominance[0] }} />
    <span className={styles.line}><span><b>{item.title}</b>{item.artist}</span>{service && <ServiceLogo service={service} size={20} />}</span>
  </>
}

export const Piece = memo(function Piece({ placement, item, selected, alone, live }: { placement: Placement; item: Item; selected: boolean; alone: boolean; live: boolean }) {
  const kind = item.type === 'sound' ? 'sound' : item.type === 'video' && item.media ? 'video' : item.type === 'music' && item.image ? 'song' : item.image ? 'picture' : 'words'
  const small = kind === 'picture' && item.width > 0 && item.width < placement.w && item.height <= placement.h
  return <div className={styles.piece} data-piece={placement.itemId} data-kind={kind} data-selected={selected || undefined}
    data-small={small || undefined} data-fades={kind === 'picture' ? fadesInto(item.colorsByDominance[0]) : undefined}
    style={{ transform: `translate(${placement.x}px, ${placement.y}px)`, width: placement.w, height: placement.h, zIndex: placement.z }}>
    {kind === 'sound' && <SoundPiece item={item} />}
    {kind === 'video' && <VideoPiece item={item} live={live} />}
    {kind === 'song' && <SongPiece item={item} />}
    {kind === 'picture' && <img src={item.image} alt={item.title} draggable={false} style={small ? undefined : { backgroundColor: item.colorsByDominance[0] }} />}
    {kind === 'words' && <p style={{ fontSize: Math.max(12, placement.w / 16) }}>{item.type === 'note' ? item.note || item.title : item.title}</p>}
    {selected && alone && CORNERS.map(corner => <span key={corner} className={styles.handle} data-handle={corner} />)}
  </div>
})
