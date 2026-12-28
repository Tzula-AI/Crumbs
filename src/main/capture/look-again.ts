import { setTimeout as sleep } from 'node:timers/promises'
import type { Display } from 'electron'
import { shootDisplay } from '../screenshot'
import type { ScreenPicture } from './picture'

interface TwoLooks {
  display: Display
  afterMs: number
  gapMs: number
  isWanted(): boolean
}

export async function lookTwice({ display, afterMs, gapMs, isWanted }: TwoLooks): Promise<[ScreenPicture, ScreenPicture] | null> {
  await sleep(afterMs)
  if (!isWanted()) return null
  const soon = await shootDisplay(display)
  await sleep(gapMs)
  if (!isWanted()) return null
  const later = await shootDisplay(display)
  return isWanted() ? [soon, later] : null
}
