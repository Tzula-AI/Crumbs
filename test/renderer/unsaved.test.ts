import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DelayedSave, holdUnsaved, saveUnfinished } from '@/app/unsaved'

class Field {
  blur = vi.fn()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('HTMLElement', Field)
  vi.stubGlobal('document', { activeElement: null })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('typing is saved once, after a pause, with the last words', () => {
  const written: string[] = []
  const saving = new DelayedSave(500)
  for (const text of ['h', 'he', 'hey']) {
    saving.later(() => written.push(text))
    vi.advanceTimersByTime(400)
  }
  expect(written).toEqual([])
  vi.advanceTimersByTime(100)
  expect(written).toEqual(['hey'])
})

test('leaving before the pause is over saves at once and not again', async () => {
  const save = vi.fn()
  const saving = new DelayedSave(500)
  saving.later(save)
  saving.now()
  expect(save).toHaveBeenCalledTimes(1)
  saving.now()
  await saveUnfinished()
  vi.advanceTimersByTime(1000)
  expect(save).toHaveBeenCalledTimes(1)
})

test('closing waits for everything unfinished, even when one save fails', async () => {
  const written = Promise.withResolvers<void>()
  const saving = new DelayedSave(500)
  saving.later(() => written.promise)
  const release = holdUnsaved(() => {
    throw new Error('refused')
  })
  let isDone = false
  const closing = saveUnfinished().then(() => (isDone = true))
  await vi.advanceTimersByTimeAsync(0)
  expect(isDone).toBe(false)
  written.resolve()
  await closing
  expect(await saveUnfinished()).toBe(false)
  release()
  expect(await saveUnfinished()).toBe(true)
})

test('closing leaves the field being typed in, so it saves the way it does on blur', async () => {
  const field = new Field()
  vi.stubGlobal('document', { activeElement: field })
  await saveUnfinished()
  expect(field.blur).toHaveBeenCalledTimes(1)
})
