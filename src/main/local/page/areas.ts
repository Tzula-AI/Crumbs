export interface Area {
  x: number
  y: number
  width: number
  height: number
}

const cellEdge = 900
const longFrom = 2.5
const mostCells = 6
const mostCellsOfLong = 8
const overlap = 0.1

export function areasOf(width: number, height: number): Area[] {
  const isLong = Math.max(width, height) / Math.min(width, height) >= longFrom
  const most = isLong ? mostCellsOfLong : mostCells
  let edge = cellEdge
  const cellsAlong = (side: number) => Math.max(1, Math.round(side / edge))
  while (cellsAlong(width) * cellsAlong(height) > most) edge *= 1.05
  const columns = cellsAlong(width)
  const rows = cellsAlong(height)
  if (columns * rows === 1) return []
  return Array.from({ length: columns * rows }, (_, at) => {
    const column = at % columns
    const row = Math.floor(at / columns)
    const left = Math.max(0, Math.round(((column - overlap) * width) / columns))
    const top = Math.max(0, Math.round(((row - overlap) * height) / rows))
    return {
      x: left,
      y: top,
      width: Math.min(width, Math.round(((column + 1 + overlap) * width) / columns)) - left,
      height: Math.min(height, Math.round(((row + 1 + overlap) * height) / rows)) - top
    }
  })
}
