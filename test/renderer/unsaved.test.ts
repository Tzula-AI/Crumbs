import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { afterSaving, DelayedSave, holdUnsaved, keepUntilSaved, saveUnfinished } from '@/app/unsaved'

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

test('a change waits for what was typed and for saves under way, and changes keep their order', async () => {
  const order: string[] = []
  const title = Promise.withResolvers<void>()
  const saving = new DelayedSave(500)
  saving.later(() => order.push('note'))
  void keepUntilSaved(title.promise.then(() => order.push('title')))
  const putBack = afterSaving(async () => order.push('put back'))
  const closed = afterSaving(async () => order.push('OK'))
  await vi.advanceTimersByTimeAsync(0)
  expect(order).toEqual(['note'])
  title.resolve()
  await Promise.all([putBack, closed])
  expect(order).toEqual(['note', 'title', 'put back', 'OK'])
})

test('a change does not run while typing can not be saved, and the typing is tried again', async () => {
  const change = vi.fn(async () => undefined)
  const save = vi.fn(async () => undefined as void).mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce(new Error('disk full'))
  const saving = new DelayedSave(500)
  saving.later(save)
  await vi.advanceTimersByTimeAsync(500)
  await expect(afterSaving(change)).rejects.toThrow('could not be saved')
  expect(change).not.toHaveBeenCalled()
  await afterSaving(change)
  expect([save.mock.calls.length, change.mock.calls.length]).toEqual([3, 1])
})

test('typing that can not be saved holds nothing up once its page is left', async () => {
  const saving = new DelayedSave(500)
  saving.later(async () => { throw new Error('gone') })
  saving.finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(await saveUnfinished()).toBe(true)
})
