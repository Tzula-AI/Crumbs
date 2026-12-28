import { useSyncExternalStore } from 'react'
import type { Item } from '@shared/types'
import { playedFraction, secondsAt } from '@/ui/format'

export interface SoundState { id: string; playing: boolean; progress: number }

type Playable = Pick<Item, 'id' | 'media' | 'durationMs'>

const SILENT: SoundState = { id: '', playing: false, progress: 0 }
const listeners = new Set<() => void>()
let state = SILENT
let savedMs = 0
let player: HTMLAudioElement | null = null
let frame = 0

function publish(next: SoundState) {
  state = next
  listeners.forEach(listener => listener())
}

function follow() {
  cancelAnimationFrame(frame)
  if (!player || player.paused) return
  publish({ ...state, playing: true, progress: playedFraction(player.currentTime, player.duration, savedMs) })
  frame = requestAnimationFrame(follow)
}

function load(item: Playable): HTMLAudioElement {
  if (!player) {
    player = new Audio()
    player.addEventListener('play', follow)
    player.addEventListener('pause', () => { if (state.id) publish({ ...state, playing: false }) })
    player.addEventListener('ended', () => publish({ ...state, playing: false, progress: 0 }))
    player.addEventListener('error', () => publish(SILENT))
  }
  if (state.id !== item.id) {
    player.pause()
    player.src = item.media
    savedMs = item.durationMs
    publish({ id: item.id, playing: false, progress: 0 })
  }
  return player
}

export const sound = {
  toggle(item: Playable) {
    if (!item.media) return
    const audio = load(item)
    if (audio.paused) void audio.play().catch(() => publish(SILENT))
    else audio.pause()
  },
  seek(item: Playable, fraction: number) {
    if (!item.media) return
    const audio = load(item)
    audio.currentTime = secondsAt(fraction, audio.duration, savedMs)
    publish({ ...state, progress: Math.min(1, Math.max(0, fraction)) })
  },
  stop(id?: string) {
    if (!player || (id && state.id !== id)) return
    player.pause()
    publish(SILENT)
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useSound(id: string): SoundState {
  return useSyncExternalStore(subscribe, () => state.id === id ? state : SILENT)
}
