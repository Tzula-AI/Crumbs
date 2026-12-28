import type { Point, Rect, Size } from '@shared/capture'

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))

export function keepInside(rect: Rect, area: Rect): Rect {
  return {
    ...rect,
    x: Math.round(clamp(rect.x, area.x, area.x + area.width - rect.width)),
    y: Math.round(clamp(rect.y, area.y, area.y + area.height - rect.height))
  }
}

export function rectAround(center: Point, width: number, height: number): Rect {
  return { x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2), width, height }
}

export const centerOf = (rect: Rect): Point => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })

export const contains = (area: Rect, point: Point) =>
  point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height

export const encloses = (outer: Rect, inner: Rect, slack = 0) =>
  outer.x <= inner.x + slack && outer.y <= inner.y + slack
  && outer.x + outer.width >= inner.x + inner.width - slack && outer.y + outer.height >= inner.y + inner.height - slack

export function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

export const moved = (rect: Rect, dx: number, dy: number): Rect => ({ ...rect, x: rect.x + dx, y: rect.y + dy })

export function toPixels(area: Rect, scale: number, limits: Size): Rect {
  const x = clamp(Math.round(area.x * scale), 0, limits.width - 1)
  const y = clamp(Math.round(area.y * scale), 0, limits.height - 1)
  return {
    x, y,
    width: clamp(Math.round((area.x + area.width) * scale) - x, 1, limits.width - x),
    height: clamp(Math.round((area.y + area.height) * scale) - y, 1, limits.height - y)
  }
}

export function placeOutside(region: Rect, size: Size, gap: number, area: Rect): Rect | null {
  const middle = centerOf(region)
  const centred = rectAround(middle, size.width, size.height)
  const candidates = [
    { ...centred, y: Math.round(region.y + region.height + gap) },
    { ...centred, y: Math.round(region.y - gap - size.height) },
    { ...centred, x: Math.round(region.x + region.width + gap) },
    { ...centred, x: Math.round(region.x - gap - size.width) }
  ]
  for (const candidate of candidates) {
    const kept = keepInside(candidate, area)
    if (encloses(area, kept) && !intersection(kept, region)) return kept
  }
  return null
}

export const roundPoint = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) })
