import type { BrowserPage, Line } from '@shared/bridge'
import type { Point, Rect } from '@shared/capture'
import { contains, intersection } from '../geometry'

export interface OpenPage extends BrowserPage {
  line: Line
  frame?: Rect
}

interface FrontWindow {
  title: string
  appName: string
  bounds: Rect
}

const SAME_WINDOW_OVERLAP = 0.7
const BROWSER_NAMES = /chrom|brave|edge|vivaldi|opera|comet|atlas|helium|thorium|firefox|librewolf|waterfox|floorp|safari|^(arc|dia|zen)\b/i
const plain = (title: string) => title.replace(/\s+/g, ' ').trim()
const areaOf = ({ width, height }: Rect) => width * height

function overlap(one: Rect, other: Rect): number {
  const shared = intersection(one, other)
  return shared ? areaOf(shared) / (areaOf(one) + areaOf(other) - areaOf(shared)) : 0
}

export function pageInWindow<T extends BrowserPage>(window: FrontWindow, pages: readonly T[]): T | null {
  const inPlace = pages.filter((page) => overlap(page.bounds, window.bounds) >= SAME_WINDOW_OVERLAP)
  const titled = inPlace.filter((page) => plain(page.title) && plain(window.title).startsWith(plain(page.title)))
  if (titled.length) return titled[0]
  return inPlace.length === 1 && BROWSER_NAMES.test(window.appName) ? inPlace[0] : null
}

export function pageWithoutWindows<T extends BrowserPage>(point: Point, pages: readonly T[]): T | null {
  return pages.find((page) => page.isFront && contains(page.bounds, point)) ?? null
}
