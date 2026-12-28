import { expect, test } from 'vitest'
import { parseMacWindows } from '../../src/main/capture/mac-windows'

test('keeps ordinary windows of other apps, front to back', () => {
  const bounds = { X: 10, Y: 30, Width: 800, Height: 600 }
  const output = JSON.stringify([
    { kCGWindowNumber: 1, kCGWindowLayer: 25, kCGWindowOwnerPID: 5, kCGWindowOwnerName: 'Control Centre', kCGWindowBounds: bounds },
    { kCGWindowNumber: 2, kCGWindowLayer: 0, kCGWindowOwnerPID: 9, kCGWindowOwnerName: 'Crumbs', kCGWindowBounds: bounds },
    { kCGWindowNumber: 3, kCGWindowLayer: 0, kCGWindowOwnerPID: 7, kCGWindowOwnerName: 'Safari', kCGWindowName: 'Posters', kCGWindowBounds: bounds }
  ])
  expect(parseMacWindows(output, 9)).toEqual([{ id: 3, title: 'Posters', appName: 'Safari', bounds: { x: 10, y: 30, width: 800, height: 600 } }])
  expect(parseMacWindows('execution error', 9)).toEqual([])
})
