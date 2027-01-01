import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { tellBinned } from '@/markup/binned'

let hasFocus: boolean
let stored: object | null
let page: EventTarget
let changed: Set<() => void>
const toasts = { toast: vi.fn(() => ''), update: vi.fn(), dismiss: vi.fn() }
beforeEach(() => {
  vi.clearAllMocks()
  changed = new Set()
  stored = null
  page = Object.assign(new EventTarget(), {
    crumbs: {
      get: async () => stored,
      onLibraryChange(listener: () => void) {
        changed.add(listener)
        return () => changed.delete(listener)
      }
    }
  })
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', { hasFocus: () => hasFocus })
})
afterEach(() => vi.unstubAllGlobals())

test('the notice closes by itself when the person is looking', () => {
  hasFocus = true
  tellBinned(toasts, 'one', 'Moved to the bin')
  expect(toasts.toast).toHaveBeenCalledWith({ id: 'moved-to-bin', title: 'Moved to the bin' })
  expect(changed.size).toBe(0)
})

test('the notice waits for the person, and then closes by itself', () => {
  hasFocus = false
  tellBinned(toasts, 'one', 'Moved to the bin')
  expect(toasts.toast).toHaveBeenCalledWith({ id: 'moved-to-bin', title: 'Moved to the bin', duration: Infinity })
  page.dispatchEvent(new Event('focus'))
  page.dispatchEvent(new Event('focus'))
  expect(toasts.update.mock.calls).toEqual([['moved-to-bin', { title: 'Moved to the bin' }]])
  expect(changed.size).toBe(0)
})

test('the notice goes when an agent takes the move to the bin back', async () => {
  hasFocus = false
  tellBinned(toasts, 'one', 'Moved to the bin')
  for (const listener of changed) listener()
  await new Promise((resolve) => setImmediate(resolve))
  expect(toasts.dismiss).not.toHaveBeenCalled()
  stored = { id: 'one' }
  for (const listener of changed) listener()
  await vi.waitFor(() => expect(toasts.dismiss).toHaveBeenCalledWith('moved-to-bin'))
  page.dispatchEvent(new Event('focus'))
  expect(toasts.update).not.toHaveBeenCalled()
})
