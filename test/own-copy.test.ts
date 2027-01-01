import { beforeEach, expect, test } from 'vitest'
import { OwnCopy } from '../src/main/copied/own'

let held: Uint8Array | null
let own: OwnCopy
beforeEach(() => {
  held = null
  own = new OwnCopy(async () => held)
})
const write = (value: number) => async () => { held = Uint8Array.of(value) }
const shot = Promise.resolve({ id: 'shot' })

test('the marked picture replaces the plain copy of the same capture, again and again', async () => {
  await own.put(shot, write(1))
  expect(await own.replace('shot', 0, write(2))).toBe(true)
  expect(await own.replace('shot', 0, write(3))).toBe(true)
  expect(held).toEqual(Uint8Array.of(3))
})

test('something copied since stays', async () => {
  await own.put(shot, write(1))
  await write(9)()
  expect(await own.replace('shot', 0, write(2))).toBe(false)
  held = null
  expect(await own.replace('shot', 0, write(2))).toBe(false)
  expect(held).toBeNull()
})

test('the copy of another capture stays, and nothing is replaced before the first copy', async () => {
  expect(await own.replace('shot', 0, write(2))).toBe(false)
  await own.put(Promise.resolve({ id: 'newer' }), write(1))
  expect(await own.replace('shot', 0, write(2))).toBe(false)
  expect(held).toEqual(Uint8Array.of(1))
})

test('a slow first copy can not come after the marked one', async () => {
  const slow = Promise.withResolvers<void>()
  void own.put(shot, async () => {
    await slow.promise
    held = Uint8Array.of(1)
  })
  const replacing = own.replace('shot', 0, write(2))
  slow.resolve()
  expect(await replacing).toBe(true)
  expect(held).toEqual(Uint8Array.of(2))
})

test('a failed copy is told and does not block the next', async () => {
  await expect(own.put(shot, async () => { throw new Error('refused') })).rejects.toThrow('refused')
  expect(await own.replace('shot', 0, write(2))).toBe(false)
  await own.put(shot, write(1))
  await expect(own.replace('shot', 0, async () => { throw new Error('refused') })).rejects.toThrow('refused')
})

test('only the copy of the same page is replaced', async () => {
  await own.put(shot, write(1), 2)
  expect(await own.replace('shot', 0, write(2))).toBe(false)
  expect(await own.replace('shot', 2, write(3))).toBe(true)
  expect(held).toEqual(Uint8Array.of(3))
})
