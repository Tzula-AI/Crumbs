import type { Rect } from '@shared/capture'
import { contains } from '../geometry'
import { listMacWindows } from './mac-windows'
import type { Part, PartSource, Point } from './parts'
import { isX11Session, windowsFrontToBack } from './x11/desktop'

export interface SeenWindow {
  id: number
  title: string
  appName: string
  bounds: Rect
}

interface WindowPartsOptions {
  ownWindowIds(): ReadonlySet<number>
  toScreenPoints(pixels: Rect): Rect
}

export class WindowParts implements PartSource {
  private seen: SeenWindow[] = []
  private looking: Promise<void> = Promise.resolve()

  constructor(private readonly options: WindowPartsOptions) {}

  begin(): Promise<void> {
    this.looking = this.look()
    return this.looking
  }

  async windowInFrontAt(point: Point): Promise<SeenWindow | null | undefined> {
    await this.looking.catch(() => {})
    return this.seen.length ? this.windowAt(point) : undefined
  }

  private async look(): Promise<void> {
    this.seen = []
    if (process.platform === 'darwin') this.seen = await listMacWindows()
    if (!isX11Session()) return
    const windows = await windowsFrontToBack(this.options.ownWindowIds())
    this.seen = windows.map((window) => ({ ...window, bounds: this.options.toScreenPoints(window.bounds) }))
  }

  windowAt(point: Point): SeenWindow | null {
    return this.seen.find((window) => contains(window.bounds, point)) ?? null
  }

  async partsAt(point: Point): Promise<Part[] | null> {
    const window = this.windowAt(point)
    return window && [{ id: `window:${window.id}`, name: 'Window', kind: 'window', bounds: window.bounds }]
  }

  async saveInputFor(): Promise<null> {
    return null
  }

  end(): void {}
}
