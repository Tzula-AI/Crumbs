import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent, Ref } from 'react'
import type { Item } from '@shared/types'
import { FullScreenIcon, VolumeHighIcon, VolumeMute01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { sound, useSound } from '@/app/sound'
import { clock, playedFraction, secondsAt } from '@/ui/format'
import { PauseGlyph, PlayGlyph } from '@/ui/glyphs'
import { isEditable, overlayOpen } from '@/ui/keys'
import { Waveform } from '@/ui/Waveform'
import view from './ItemView.module.css'
import styles from './Players.module.css'

const KEY_STEP = 0.05

function usePlayerKeys(toggle: () => void, mute?: () => void, fill?: () => void) {
  const latest = useRef({ toggle, mute, fill })
  latest.current = { toggle, mute, fill }
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditable(target) || overlayOpen()) return
      if (event.key === ' ' && target.closest('button, [role="slider"], [role="switch"], summary')) return
      if (event.key === ' ' || event.key === 'k') { event.preventDefault(); latest.current.toggle() }
      else if (event.key === 'm' && latest.current.mute) latest.current.mute()
      else if (event.key === 'f' && latest.current.fill) latest.current.fill()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

interface ScrubProps {
  progress: number
  totalMs: number
  className: string
  onSeek(fraction: number): void
  onToggle(): void
  children: React.ReactNode
}

function Scrub({ progress, totalMs, className, onSeek, onToggle, children }: ScrubProps) {
  function at(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    onSeek((event.clientX - box.left) / box.width)
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const to = event.key === 'ArrowRight' ? progress + KEY_STEP : event.key === 'ArrowLeft' ? progress - KEY_STEP : event.key === 'Home' ? 0 : event.key === 'End' ? 1 : null
    if (to !== null) { event.preventDefault(); onSeek(Math.min(1, Math.max(0, to))) }
    else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); onToggle() }
  }
  return <div className={className} role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(totalMs / 1000)}
    aria-valuenow={Math.round(progress * totalMs / 1000)} aria-valuetext={`${clock(progress * totalMs)} of ${clock(totalMs)}`}
    onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); at(event) }} onPointerMove={event => { if (event.buttons) at(event) }} onKeyDown={onKeyDown}>
    {children}
  </div>
}

export function VideoPlayer({ item, ratio, ref }: { item: Item; ratio: number; ref: Ref<HTMLDivElement> }) {
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [progress, setProgress] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [broken, setBroken] = useState(false)
  const totalMs = seconds > 0 ? seconds * 1000 : item.durationMs

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function follow() {
      const node = video.current
      if (node) setProgress(playedFraction(node.currentTime, node.duration, item.durationMs))
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, item.durationMs])

  const toggle = () => {
    const node = video.current
    if (!node) return
    if (node.paused) void node.play().catch(() => undefined)
    else node.pause()
  }
  const seek = (fraction: number) => {
    const node = video.current
    if (!node) return
    node.currentTime = secondsAt(fraction, node.duration, item.durationMs)
    setProgress(Math.min(1, Math.max(0, fraction)))
  }
  const fill = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else {
      const player = video.current?.parentElement
      player?.focus()
      void player?.requestFullscreen().catch(() => undefined)
    }
  }
  usePlayerKeys(toggle, () => setMuted(now => !now), fill)

  return <div ref={ref} tabIndex={-1} className={`${view.picture} ${styles.player}`} style={{ '--ratio': ratio, backgroundColor: item.colorsByDominance[0] } as CSSProperties}>
    <video ref={video} src={item.media} poster={item.image || undefined} muted={muted} loop playsInline autoPlay disablePictureInPicture aria-label={item.title}
      onClick={toggle} onDoubleClick={fill} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setBroken(true)}
      onLoadedMetadata={event => { if (Number.isFinite(event.currentTarget.duration)) setSeconds(event.currentTarget.duration) }} />
    {broken
      ? <p className={styles.broken} data-glass="dark" role="alert">This video can not be played here. Drag it out of Crumbs to open it in another app.</p>
      : <div className={styles.controls} data-glass="dark">
        <button type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}><Icon icon={playing ? PauseGlyph : PlayGlyph} /></button>
        <Scrub className={styles.scrub} progress={progress} totalMs={totalMs} onSeek={seek} onToggle={toggle}><span><span style={{ width: `${progress * 100}%` }} /></span></Scrub>
        <button type="button" aria-label={muted ? 'Turn sound on' : 'Turn sound off'} aria-pressed={!muted} onClick={() => setMuted(now => !now)}><Icon icon={muted ? VolumeMute01Icon : VolumeHighIcon} /></button>
        <button type="button" aria-label="Full screen" onClick={fill}><Icon icon={FullScreenIcon} /></button>
      </div>}
  </div>
}

export function SoundPlayer({ item, ref }: { item: Item; ref: Ref<HTMLDivElement> }) {
  const playback = useSound(item.id)
  const toggle = () => sound.toggle(item)
  usePlayerKeys(toggle)
  useEffect(() => () => sound.stop(item.id), [item.id])

  return <div ref={ref} className={styles.soundStage}>
    <Scrub className={styles.soundScrub} progress={playback.progress} totalMs={item.durationMs} onSeek={fraction => sound.seek(item, fraction)} onToggle={toggle}>
      <Waveform bars={item.waveform} progress={playback.progress} />
    </Scrub>
    <div className={styles.soundBar}>
      <button type="button" aria-label={playback.playing ? 'Pause' : 'Play'} disabled={!item.media} onClick={toggle}><Icon icon={playback.playing ? PauseGlyph : PlayGlyph} size={20} /></button>
      <span>{clock(playback.progress * item.durationMs)}</span>
      <span>{clock(item.durationMs)}</span>
    </div>
  </div>
}
