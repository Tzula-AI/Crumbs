export interface Point { x: number; y: number }
export interface Rect extends Point { width: number; height: number }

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
