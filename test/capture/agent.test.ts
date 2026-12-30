import { beforeEach, expect, test, vi } from 'vitest'
import { captureForAgent } from '../../src/main/capture/agent'
import type { Surface } from '../../src/main/capture/surfaces'

const { permission, shoot, bitmap, windows, sources } = vi.hoisted(() => ({
  permission: vi.fn(() => true),
  shoot: vi.fn(async () => ({ width: 4, height: 3, bgra: Buffer.from(Array.from({ length: 48 }, (_, i) => i)) })),
  bitmap: vi.fn((bytes: Buffer) => ({ toPNG: () => bytes, toJPEG: () => bytes })),
  windows: vi.fn(async () => [{ id: 72, bounds: { width: 128, height: 96 } }]),
  sources: vi.fn(async () => [51, 72].map((id) => ({ id: `window:${id}:0`, thumbnail: { isEmpty: () => false, toPNG: () => Buffer.from([id]) } })))
}))
vi.mock('../../src/main/screenshot', () => ({ mayCaptureScreen: permission, shootDisplay: shoot }))
vi.mock('../../src/main/capture/x11/desktop', () => ({ isX11Session: () => true, windowsFrontToBack: windows }))
vi.mock('../../src/main/capture/mac-windows', () => ({ listMacWindows: windows }))
vi.mock('electron', () => ({
  screen: { getCursorScreenPoint: () => ({ x: 420, y: 330 }), getDisplayNearestPoint: (point: unknown) => point, getDisplayMatching: () => ({}), getPrimaryDisplay: () => ({}) },
  BrowserWindow: { getAllWindows: () => [{ getNativeWindowHandle: () => Buffer.from([51, 0, 0, 0]) }] },
  nativeImage: { createFromBitmap: bitmap }, desktopCapturer: { getSources: sources }
}))
const floating = { makeInvisible: vi.fn(), makeVisible: vi.fn() } as unknown as Surface
beforeEach(() => { vi.clearAllMocks() })

test('a busy capture or missing permission leaves the desktop alone', async () => {
  await expect(captureForAgent('screen', undefined, true, [floating])).rejects.toThrow('busy')
  expect(permission).not.toHaveBeenCalled()
  permission.mockReturnValueOnce(false)
  await expect(captureForAgent('window', undefined, false, [floating])).rejects.toThrow('System Settings')
  expect(floating.makeInvisible).not.toHaveBeenCalled()
  expect(shoot).not.toHaveBeenCalled()
  expect(sources).not.toHaveBeenCalled()
})

test('screen uses the pointer display and crops in physical pixels', async () => {
  expect(await captureForAgent('screen', undefined, false, [floating])).toHaveLength(48)
  expect(shoot).toHaveBeenCalledWith({ x: 420, y: 330 })
  expect(floating.makeInvisible).toHaveBeenCalledBefore(shoot)
  expect(floating.makeVisible).toHaveBeenCalledAfter(shoot)
  const crop = await captureForAgent('screen', { x: 1, y: 1, width: 1, height: 2 }, false, [floating])
  expect([...crop]).toEqual([20, 21, 22, 23, 36, 37, 38, 39])
})

test('an area crossing the display edge is refused, not clipped', async () => {
  await expect(captureForAgent('screen', { x: 3, y: 1, width: 2, height: 1 }, false, [floating])).rejects.toThrow('fit inside')
  expect(bitmap).not.toHaveBeenCalled()
  expect(floating.makeVisible).toHaveBeenCalledOnce()
})

test('window selects the front external window and never falls back to screen pixels', async () => {
  expect([...await captureForAgent('window', undefined, false, [])]).toEqual([72])
  sources.mockResolvedValueOnce([])
  await expect(captureForAgent('window', undefined, false, [])).rejects.toThrow('front window')
  expect(shoot).not.toHaveBeenCalled()
})
