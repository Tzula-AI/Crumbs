import type { Point, Rect } from '@shared/capture'

interface Seen {
  offset: Point
  shape: string
}

declare const mozInnerScreenX: number | undefined
declare const mozInnerScreenY: number | undefined

const tellsItsPlace = () => typeof mozInnerScreenX === 'number' && typeof mozInnerScreenY === 'number'
const hidesItsPlace = () => tellsItsPlace() && !mozInnerScreenX && !mozInnerScreenY && outerHeight === innerHeight
const shapeNow = () => [outerWidth, outerHeight, innerWidth, innerHeight, devicePixelRatio].join()

export class ScreenMap {
  private lastEvent: { screen: Point; client: Point; window: Point; shape: string } | null = null
  private seen: Seen | null = null

  watch(): void {
    const remember = (event: MouseEvent) => {
      if (!event.isTrusted) return
      this.lastEvent = { screen: { x: event.screenX, y: event.screenY }, client: { x: event.clientX, y: event.clientY }, window: { x: screenX, y: screenY }, shape: shapeNow() }
    }
    for (const name of ['mousemove', 'mousedown', 'mouseover'] as const) addEventListener(name, remember, { capture: true, passive: true })
  }

  toPage(point: Point, zoom: number, frame?: Rect): Point {
    const origin = this.origin(zoom, frame)
    const { scale, offsetLeft, offsetTop } = pinch()
    return { x: (point.x - origin.x) / (zoom * scale) + offsetLeft, y: (point.y - origin.y) / (zoom * scale) + offsetTop }
  }

  toScreen({ x, y, width, height }: Rect, zoom: number, frame?: Rect): Rect {
    const origin = this.origin(zoom, frame)
    const { scale, offsetLeft, offsetTop } = pinch()
    const size = zoom * scale
    return { x: origin.x + (x - offsetLeft) * size, y: origin.y + (y - offsetTop) * size, width: width * size, height: height * size }
  }

  private origin(zoom: number, frame?: Rect): Point {
    if (!tellsItsPlace()) return this.originFromEvents(zoom, frame)
    if (!hidesItsPlace()) return { x: mozInnerScreenX! * zoom, y: mozInnerScreenY! * zoom }
    return frame ? cornerIn(frame, zoom) : { x: 0, y: 0 }
  }

  private originFromEvents(zoom: number, frame?: Rect): Point {
    const shape = shapeNow()
    const { lastEvent } = this
    if (lastEvent?.shape === shape) {
      const { scale, offsetLeft, offsetTop } = pinch()
      this.seen = {
        shape,
        offset: {
          x: lastEvent.screen.x - (lastEvent.client.x - offsetLeft) * zoom * scale - lastEvent.window.x,
          y: lastEvent.screen.y - (lastEvent.client.y - offsetTop) * zoom * scale - lastEvent.window.y
        }
      }
      this.lastEvent = null
    }
    if (this.seen?.shape === shape) return { x: screenX + this.seen.offset.x, y: screenY + this.seen.offset.y }
    if (frame) return cornerIn(frame, zoom)
    const side = Math.max(0, (outerWidth - innerWidth * zoom) / 2)
    return { x: screenX + side, y: screenY + Math.max(0, outerHeight - innerHeight * zoom - side) }
  }
}

const cornerIn = (frame: Rect, zoom: number): Point => ({ x: frame.x + (frame.width - innerWidth * zoom) / 2, y: frame.y + frame.height - innerHeight * zoom })
const pinch = () => visualViewport ?? { scale: 1, offsetLeft: 0, offsetTop: 0 }
