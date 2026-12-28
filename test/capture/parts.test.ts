import { expect, test } from 'vitest'
import { Parts, type Part, type PartSource } from '../../src/main/capture/parts'

const part = (id: string, kind: Part['kind'], x: number, y: number, width: number, height: number): Part => ({ id, name: id, kind, bounds: { x, y, width, height } })

function source(found: Part[] | null, more: Partial<PartSource> = {}): PartSource & { ended: number } {
  const made = { ended: 0, begin: async () => {}, partsAt: async () => found, saveInputFor: async () => null, end: () => void made.ended++, ...more }
  return made
}

const window = part('window', 'window', 0, 0, 1000, 800)

test('the first source that answers wins, and the window closes the chain', async () => {
  const exact = source([part('button', 'button', 10, 10, 50, 20), part('page', 'page', 0, 80, 1000, 720)])
  const detected = source([part('box', 'card', 5, 5, 80, 60)])
  const parts = new Parts([exact, detected, source([window])])
  parts.begin()
  expect((await parts.smallestToLargestAt({ x: 20, y: 15 })).map(({ id }) => id)).toEqual(['button', 'page', 'window'])
})

test('a source that fails, or has nothing, is passed over', async () => {
  const broken = source([part('never', 'card', 0, 0, 10, 10)], { begin: async () => { throw new Error('gone') } })
  const parts = new Parts([broken, source(null), source([part('box', 'card', 5, 5, 80, 60), part('desk', 'section', 0, 0, 1920, 1080)]), source([window])])
  parts.begin()
  expect((await parts.smallestToLargestAt({ x: 20, y: 15 })).map(({ id }) => id)).toEqual(['box', 'window'])
})

test('a source that needs a second to look at the screen is still asked first', async () => {
  const slow = source([part('box', 'card', 5, 5, 80, 60)], { begin: () => new Promise((done) => setTimeout(done, 1000)) })
  const parts = new Parts([slow, source([window])])
  parts.begin()
  expect((await parts.smallestToLargestAt({ x: 20, y: 15 })).map(({ id }) => id)).toEqual(['box', 'window'])
})

test('what is saved comes from the source that gave the part, even while the overlay closes', async () => {
  const { promise, resolve } = Promise.withResolvers<{ pageUrl: string }>()
  const exact = source([part('button', 'button', 10, 10, 50, 20)], { saveInputFor: () => promise })
  const parts = new Parts([exact, source([window])])
  parts.begin()
  const [button] = await parts.smallestToLargestAt({ x: 20, y: 15 })
  const saving = parts.saveInputFor(button, new Uint8Array())
  parts.end()
  expect(exact.ended).toBe(0)
  resolve({ pageUrl: 'https://example.com' })
  expect(await saving).toEqual({ pageUrl: 'https://example.com' })
  expect(exact.ended).toBe(1)
})

test('the overlay hears when a slow source is ready, unless it has closed', async () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  const parts = new Parts([source([], { begin: () => promise })])
  let ready = 0
  parts.begin(() => ready++)
  resolve()
  await new Promise((done) => setTimeout(done))
  expect(ready).toBe(1)
  parts.begin(() => ready++)
  parts.end()
  await new Promise((done) => setTimeout(done))
  expect(ready).toBe(1)
})

test('a scrolling page is offered only when a source has one', async () => {
  const page = part('page', 'page', 0, 80, 1000, 720)
  const without = new Parts([source([window])])
  without.begin()
  expect(await without.scrollingPageAt({ x: 1, y: 1 })).toBeNull()
  const withPage = new Parts([source(null, { scrollingPageAt: async () => page }), source([window])])
  withPage.begin()
  expect(await withPage.scrollingPageAt({ x: 1, y: 1 })).toEqual(page)
})
