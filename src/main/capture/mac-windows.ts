import { execFile } from 'node:child_process'
import type { SeenWindow } from './window-source'

const LIST_WINDOWS = `
ObjC.import('CoreGraphics')
const list = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID)
JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject(list)))`

interface CgWindow {
  kCGWindowNumber?: number
  kCGWindowLayer?: number
  kCGWindowOwnerPID?: number
  kCGWindowOwnerName?: string
  kCGWindowName?: string
  kCGWindowBounds?: { X: number; Y: number; Width: number; Height: number }
}

const SMALLEST_EDGE = 40

export function parseMacWindows(output: string, ownPid: number): SeenWindow[] {
  let windows: CgWindow[]
  try {
    windows = JSON.parse(output) as CgWindow[]
  } catch {
    return []
  }
  if (!Array.isArray(windows)) return []
  return windows.flatMap((window) => {
    const bounds = window.kCGWindowBounds
    if (!bounds || window.kCGWindowLayer !== 0 || window.kCGWindowOwnerPID === ownPid) return []
    if (bounds.Width < SMALLEST_EDGE || bounds.Height < SMALLEST_EDGE) return []
    return [{
      id: window.kCGWindowNumber ?? 0,
      title: window.kCGWindowName ?? '',
      appName: window.kCGWindowOwnerName ?? '',
      bounds: { x: bounds.X, y: bounds.Y, width: bounds.Width, height: bounds.Height }
    }]
  })
}

export function listMacWindows(): Promise<SeenWindow[]> {
  return new Promise((done) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', LIST_WINDOWS], { timeout: 1500, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) =>
      done(error ? [] : parseMacWindows(stdout, process.pid)))
  })
}
