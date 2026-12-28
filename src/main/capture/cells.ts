export interface CellGroup {
  left: number
  top: number
  right: number
  bottom: number
  count: number
}

export function groupCells(isSet: Uint8Array, columns: number, rows: number, reach: number): CellGroup[] {
  const isLeft = isSet.slice()
  const groups: CellGroup[] = []
  const stack: number[] = []
  for (let start = 0; start < isLeft.length; start++) {
    if (!isLeft[start]) continue
    const group = { left: columns, top: rows, right: 0, bottom: 0, count: 0 }
    stack.push(start)
    isLeft[start] = 0
    while (stack.length) {
      const cell = stack.pop()!
      const column = cell % columns
      const row = (cell - column) / columns
      group.left = Math.min(group.left, column)
      group.right = Math.max(group.right, column + 1)
      group.top = Math.min(group.top, row)
      group.bottom = Math.max(group.bottom, row + 1)
      group.count++
      for (let nearRow = Math.max(0, row - reach); nearRow <= Math.min(rows - 1, row + reach); nearRow++) {
        for (let nearColumn = Math.max(0, column - reach); nearColumn <= Math.min(columns - 1, column + reach); nearColumn++) {
          const near = nearRow * columns + nearColumn
          if (!isLeft[near]) continue
          isLeft[near] = 0
          stack.push(near)
        }
      }
    }
    groups.push(group)
  }
  return groups
}
