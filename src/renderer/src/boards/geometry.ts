import type { Item, Placement } from '@shared/types'

export interface Rect { x: number; y: number; w: number; h: number }
export interface Camera { x: number; y: number; z: number }

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 4

export function boundsOf(rects: Rect[]): Rect | null {
  if (!rects.length) return null
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y))
  return { x, y, w: Math.max(...rects.map(r => r.x + r.w)) - x, h: Math.max(...rects.map(r => r.y + r.h)) - y }
}

export function fitCamera(placements: Placement[], width: number, height: number): Camera {
  const bounds = boundsOf(placements)
  if (!bounds || !width || !height) return { x: width / 2, y: height / 2, z: 1 }
  const z = Math.max(MIN_ZOOM, Math.min(1, (width - 120) / bounds.w, (height - 160) / bounds.h))
  return { x: (width - bounds.w * z) / 2 - bounds.x * z, y: (height - bounds.h * z) / 2 - bounds.y * z, z }
}

export function zoomAt(camera: Camera, factor: number, px: number, py: number): Camera {
  const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.z * factor))
  const ratio = z / camera.z
  return { x: px - (px - camera.x) * ratio, y: py - (py - camera.y) * ratio, z }
}

export interface Snap { dx: number; dy: number; guideX: number | null; guideY: number | null }

export function snapMove(moving: Rect, others: Rect[], threshold: number): Snap {
  const snap: Snap = { dx: 0, dy: 0, guideX: null, guideY: null }
  let bestX = threshold, bestY = threshold
  const xs = [moving.x, moving.x + moving.w / 2, moving.x + moving.w]
  const ys = [moving.y, moving.y + moving.h / 2, moving.y + moving.h]
  for (const other of others) {
    for (const target of [other.x, other.x + other.w / 2, other.x + other.w]) {
      for (const edge of xs) {
        if (Math.abs(target - edge) < bestX) { bestX = Math.abs(target - edge); snap.dx = target - edge; snap.guideX = target }
      }
    }
    for (const target of [other.y, other.y + other.h / 2, other.y + other.h]) {
      for (const edge of ys) {
        if (Math.abs(target - edge) < bestY) { bestY = Math.abs(target - edge); snap.dy = target - edge; snap.guideY = target }
      }
    }
  }
  return snap
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function tidy(placements: Placement[]): Placement[] {
  if (!placements.length) return placements
  const rowHeight = 260, gap = 24
  const ordered = [...placements].sort((a, b) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x)
  const total = ordered.reduce((sum, p) => sum + rowHeight * p.w / p.h + gap, 0)
  const maxWidth = Math.max(900, Math.sqrt(total * (rowHeight + gap) * 1.6))
  let x = 0, y = 0
  const placed = new Map<string, Placement>()
  ordered.forEach((p, index) => {
    const w = Math.round(rowHeight * p.w / p.h)
    if (x > 0 && x + w > maxWidth) { x = 0; y += rowHeight + gap }
    placed.set(p.itemId, { ...p, x, y, w, h: rowHeight, z: index + 1 })
    x += w + gap
  })
  return placements.map(p => placed.get(p.itemId)!)
}

export function defaultSize(item: Item): { w: number; h: number } {
  if (item.type === 'sound') return { w: 380, h: 175 }
  if (item.type === 'music') return { w: 250, h: 300 }
  return item.width > 0 ? { w: Math.round(280 * item.width / item.height), h: 280 } : { w: 260, h: 180 }
}

export function nearestInView<T extends Rect>(rects: T[], camera: Camera, width: number, height: number, max: number): T[] {
  const view = { x: -camera.x / camera.z, y: -camera.y / camera.z, w: width / camera.z, h: height / camera.z }
  const cx = view.x + view.w / 2, cy = view.y + view.h / 2
  const far = (rect: Rect) => Math.hypot(rect.x + rect.w / 2 - cx, rect.y + rect.h / 2 - cy)
  return rects.filter(rect => intersects(rect, view)).sort((a, b) => far(a) - far(b)).slice(0, max)
}

export function placeBeside(placements: Placement[], itemId: string, size: { w: number; h: number }): Placement {
  const bounds = boundsOf(placements)
  return { itemId, x: bounds ? bounds.x + bounds.w + 40 : 0, y: bounds?.y ?? 0, z: Math.max(0, ...placements.map(p => p.z)) + 1, ...size }
}
