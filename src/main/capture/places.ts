import { screen, type Display } from 'electron'
import type { Rect } from '@shared/capture'
import { intersection, placeOutside, rectAround } from '../geometry'

export const DOCK = { width: 520, height: 460 }
export const PILL_ABOVE_BOTTOM = 48
const RECORDER = { width: 280, height: 72 }
const OUTLINE_GAP = 5

export function dockPlace({ x, y, width, height }: Rect): Rect {
  return { x: Math.round(x + width / 2 - DOCK.width / 2), y: y + height - DOCK.height, ...DOCK }
}

export function recorderPlace(region: Rect | null, { workArea }: Display): { bounds: Rect; isInsideRegion: boolean } {
  const atBottomOf = ({ x, y, width, height }: Rect) =>
    rectAround({ x: x + width / 2, y: y + height - PILL_ABOVE_BOTTOM }, RECORDER.width, RECORDER.height)
  if (!region) return { bounds: atBottomOf(workArea), isInsideRegion: false }
  const beside = placeOutside(region, RECORDER, OUTLINE_GAP, workArea)
  if (beside) return { bounds: beside, isInsideRegion: false }
  const other = screen.getAllDisplays().find((display) => !intersection(display.bounds, region))
  return { bounds: atBottomOf(other?.workArea ?? workArea), isInsideRegion: !other }
}

export function toScreenPoints(pixels: Rect): Rect {
  const corner = screen.screenToDipPoint({ x: pixels.x, y: pixels.y })
  const { scaleFactor } = screen.getDisplayNearestPoint(corner)
  return { ...corner, width: pixels.width / scaleFactor, height: pixels.height / scaleFactor }
}
