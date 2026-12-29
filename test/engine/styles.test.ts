import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine, EngineOptions } from '../../src/main/engine/contract'
import { styleRules } from '../../src/main/engine/styles'
import { exampleAi, fakeAi, fakePng, settled, testSpace, type Rgb, type TestSpace } from './helpers'

const dayMs = 24 * 60 * 60 * 1000
const start = Date.UTC(2026, 0, 5, 12)

let space: TestSpace
let now: number
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  now = start
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const open = (overrides?: Partial<EngineOptions>) => space.open(overrides, { now: () => now })

interface LookAlike {
  tags: string[]
  color: Rgb
}

const warm: LookAlike = { tags: ['ceramic', 'handmade', 'warm'], color: [200, 90, 40] }
const neon: LookAlike = { tags: ['cyberpunk', 'neon', 'night'], color: [40, 60, 240] }

async function saveLook(engine: Engine, { tags, color }: LookAlike, count: number, overMs: number, isPrivate = false): Promise<string[]> {
  const from = now
  const ids: string[] = []
  for (let index = 0; index < count; index++) {
    now = from + Math.round((overMs * index) / (count - 1))
    const { id } = await engine.save({ kind: 'image', bytes: fakePng(40, 30, [color]), isPrivate })
    await engine.update(id, { tags })
    ids.push(id)
  }
  return ids
}

async function saveUnrelated(engine: Engine): Promise<void> {
  const colors: Rgb[] = [[20, 160, 60], [230, 220, 40], [240, 90, 190], [90, 90, 90], [10, 200, 200]]
  for (const [index, color] of colors.entries()) {
    const { id } = await engine.save({ kind: 'image', bytes: fakePng(20, 20, [color]) })
    await engine.update(id, { tags: [`only ${index}`] })
  }
}

async function suggestionAfterTwoChecks(engine: Engine) {
  const first = await engine.styleSuggestion()
  if (first) return first
  now += styleRules.checkEveryMs
  return engine.styleSuggestion()
}

test('styles hold items, show their colors and covers, and keep items when deleted', async () => {
  const engine = await open()
  const ids = await saveLook(engine, warm, 5, dayMs)
  const note = await engine.save({ kind: 'text', text: 'Glaze recipe' })
  const style = await engine.createStyle(' Warm  clay ', ids.slice(0, 4))
  expect(style).toMatchObject({ name: 'Warm clay', description: '', count: 4 })
  expect(style.covers).toEqual([3, 2, 1, 0].map((index) => `media://thumb/${ids[index]}`))
  expect(style.colors).toHaveLength(1)

  await engine.addToStyle(style.id, [ids[4], note.id, ids[0]])
  expect(await engine.style(style.id)).toMatchObject({ count: 6 })
  expect((await engine.get(note.id))!.styleIds).toEqual([style.id])
  expect((await engine.query({ styleId: style.id, type: 'note' })).total).toBe(1)
  await engine.removeFromStyle(style.id, [note.id])
  expect(await engine.updateStyle(style.id, { description: 'Clay and glaze.' })).toMatchObject({ name: 'Warm clay', count: 5 })
  await expect(engine.updateStyle(style.id, { name: ' ' })).rejects.toThrow('Give the style a name.')
  await expect(engine.addToStyle('gone', ids)).rejects.toThrow('no longer exists')

  await engine.deleteStyleKeepingItems(style.id)
  expect(await engine.styles()).toEqual([])
  expect(await engine.get(ids[0])).toMatchObject({ styleIds: [] })
})

test('binned items leave their style and board, and return to both', async () => {
  const engine = await open()
  const [one, two] = await saveLook(engine, warm, 2, dayMs)
  const style = await engine.createStyle('Clay', [one, two])
  const board = await engine.createBoard('Kitchen', [one, two])
  const before = [await engine.style(style.id), await engine.board(board.id)]
  await engine.moveToBin([one])
  expect(await engine.style(style.id)).toMatchObject({ count: 1, covers: [`media://thumb/${two}`] })
  expect((await engine.query({ styleId: style.id })).total).toBe(1)
  const bin = await engine.query({ isInBin: true })
  expect(bin).toMatchObject({ total: 1, items: [{ id: one, binnedAt: now }] })
  expect((await engine.query({ isInBin: true, tag: 'warm' })).total).toBe(1)
  expect((await engine.query({ isInBin: true, text: 'ceramic' })).total).toBe(1)
  await engine.restoreFromBin([one])
  expect([await engine.style(style.id), await engine.board(board.id)]).toEqual(before)
})

test('the bin lists the last binned first and is emptied for good', async () => {
  const engine = await open()
  const ids = await saveLook(engine, warm, 3, dayMs)
  for (const id of [ids[2], ids[0]]) {
    now += 1000
    await engine.moveToBin([id])
  }
  expect((await engine.query({ isInBin: true })).items.map(({ id }) => id)).toEqual([ids[0], ids[2]])
  await engine.emptyBin()
  await engine.restoreFromBin(ids)
  expect((await engine.query({})).items.map(({ id }) => id)).toEqual([ids[1]])
})

test('a look that lasts is suggested after two checks, named from its tags, and made only when accepted', async () => {
  const engine = await open()
  const ids = await saveLook(engine, warm, 9, 3 * dayMs)
  await saveUnrelated(engine)
  expect(await engine.styleSuggestion()).toBeNull()
  now += styleRules.checkEveryMs - 1
  expect(await engine.styleSuggestion()).toBeNull()
  now += 1
  const suggestion = (await engine.styleSuggestion())!
  expect(suggestion).toMatchObject({ name: 'Ceramic handmade', description: 'Often tagged ceramic, handmade and warm.' })
  expect(suggestion.items.map(({ id }) => id).sort()).toEqual([...ids].sort())
  expect(suggestion.colors).toHaveLength(1)
  expect(await engine.styles()).toEqual([])

  await engine.close()
  const reopened = await open()
  expect(await reopened.styleSuggestion()).toEqual(suggestion)
  const style = await reopened.acceptStyle(suggestion.id, { name: 'Clay', description: ' Clay and  glaze. ', itemIds: ids.slice(1) })
  expect(style).toMatchObject({ name: 'Clay', description: 'Clay and glaze.', count: 8 })
  await expect(reopened.acceptStyle(suggestion.id, { name: 'Again', description: '', itemIds: ids })).rejects.toThrow('no longer available')
  expect(await reopened.styles()).toEqual([style])
})

test.each([
  ['fewer than 8 items', async (engine: Engine) => void (await saveLook(engine, warm, 7, 4 * dayMs))],
  ['items saved within 3 days', async (engine: Engine) => void (await saveLook(engine, warm, 12, 3 * dayMs - 1000))],
  [
    'items with nothing in common',
    async (engine: Engine) => {
      for (let index = 0; index < 4; index++) {
        await saveUnrelated(engine)
        now += dayMs
      }
    }
  ]
])('%s are not suggested', async (_name, fill) => {
  const engine = await open()
  await fill(engine)
  for (let check = 0; check < 4; check++) {
    expect(await engine.styleSuggestion()).toBeNull()
    now += styleRules.checkEveryMs
  }
})

test('a group that has changed between two checks is not suggested yet', async () => {
  const engine = await open()
  const ids = await saveLook(engine, warm, 8, 3 * dayMs)
  expect(await engine.styleSuggestion()).toBeNull()
  await engine.moveToBin(ids.slice(0, 5))
  await saveLook(engine, warm, 12, 4 * dayMs)
  expect(await engine.styleSuggestion()).toBeNull()
  now += styleRules.checkEveryMs
  expect(await engine.styleSuggestion()).not.toBeNull()
})

test('a second look waits a day after the first, even when that was accepted', async () => {
  const engine = await open()
  await saveLook(engine, warm, 9, 3 * dayMs)
  now = start
  await saveLook(engine, neon, 8, 3 * dayMs)
  const first = (await suggestionAfterTwoChecks(engine))!
  const offeredAt = now
  await engine.acceptStyle(first.id, { name: 'First', description: first.description, itemIds: first.items.map(({ id }) => id) })
  while (now < offeredAt + dayMs - 1) {
    expect(await engine.styleSuggestion()).toBeNull()
    now = Math.min(now + styleRules.checkEveryMs, offeredAt + dayMs - 1)
  }
  now += styleRules.checkEveryMs
  const second = (await engine.styleSuggestion())!
  expect(second.items[0].tags).not.toEqual(first.items[0].tags)
  expect(await engine.styles()).toHaveLength(1)
})

test.each(['later', 'never'] as const)('"%s" can be undone until the app closes', async (how) => {
  const engine = await open()
  await saveLook(engine, warm, 9, 3 * dayMs)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  await engine.declineStyle(suggestion.id, how)
  expect(await engine.styleSuggestion()).toBeNull()
  await engine.reopenStyle(suggestion.id)
  expect(await engine.styleSuggestion()).toEqual(suggestion)
  await expect(engine.reopenStyle(suggestion.id)).rejects.toThrow('no longer available')

  await engine.declineStyle(suggestion.id, how)
  await engine.close()
  const second = await open()
  await expect(second.reopenStyle(suggestion.id)).rejects.toThrow('no longer available')
})

test('"later" waits seven days', async () => {
  const engine = await open()
  await saveLook(engine, warm, 9, 3 * dayMs)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  await engine.declineStyle(suggestion.id, 'later')
  const declinedAt = now
  while (now < declinedAt + 7 * dayMs - 1) {
    expect(await engine.styleSuggestion()).toBeNull()
    now = Math.min(now + styleRules.checkEveryMs, declinedAt + 7 * dayMs - 1)
  }
  now += styleRules.checkEveryMs
  expect(await engine.styleSuggestion()).toMatchObject({ name: suggestion.name })
})

test('"never" also covers new items with the same look, after the old ones are gone', async () => {
  const engine = await open()
  const ids = await saveLook(engine, warm, 9, 3 * dayMs)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  await engine.declineStyle(suggestion.id, 'never')
  await engine.moveToBin(ids)
  await engine.emptyBin()
  now += 30 * dayMs
  await saveLook(engine, warm, 10, 4 * dayMs)
  for (let check = 0; check < 4; check++) {
    expect(await engine.styleSuggestion()).toBeNull()
    now += styleRules.checkEveryMs
  }
})

test('a look that already has a style is not suggested, and its style stays as it is', async () => {
  const ai = fakeAi()
  const engine = await open({ privateAi: exampleAi, fetch: ai.fetch })
  const ids = await saveLook(engine, warm, 5, dayMs)
  const style = await engine.createStyle('My clay', ids)
  await saveLook(engine, warm, 9, 4 * dayMs)
  expect(await suggestionAfterTwoChecks(engine)).toBeNull()
  expect(await engine.style(style.id)).toEqual(style)
})

test('an open suggestion shrinks with its items and is withdrawn below 8', async () => {
  const engine = await open()
  const ids = await saveLook(engine, warm, 9, 3 * dayMs)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  await engine.moveToBin([ids[0]])
  expect((await engine.styleSuggestion())!.items).toHaveLength(8)
  await engine.createStyle('Mine', [ids[1]])
  expect(await engine.styleSuggestion()).toBeNull()
  await expect(engine.declineStyle(suggestion.id, 'later')).rejects.toThrow('no longer available')
})

test('AI names a suggestion from at most 9 pictures that are not private', async () => {
  const ai = fakeAi((content) =>
    Array.isArray(content) && content.length > 2
      ? { name: 'Burnt clay', description: 'Warm orange surfaces with soft light.' }
      : { title: 'Cup', summary: 'A cup.', tags: warm.tags }
  )
  const engine = await open({ privateAi: exampleAi, fetch: ai.fetch })
  const shared = await saveLook(engine, warm, 10, 3 * dayMs)
  const secret = await saveLook(engine, { ...warm, tags: [...warm.tags, 'hush'] }, 8, dayMs, true)
  for (const id of shared) await settled(engine, id)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  expect(suggestion).toMatchObject({ name: 'Burnt clay', description: 'Warm orange surfaces with soft light.' })
  expect(suggestion.items.map(({ id }) => id)).toEqual(expect.arrayContaining(secret))
  const naming = ai.chats.filter(({ content }) => Array.isArray(content) && content.length > 2)
  expect(naming).toHaveLength(1)
  const parts = naming[0].content as { type: string }[]
  expect(parts.filter(({ type }) => type === 'image_url')).toHaveLength(9)
  expect(JSON.stringify(ai.requests)).not.toContain('hush')
})

test('a look made only of private items is named without AI', async () => {
  const ai = fakeAi()
  const engine = await open({ privateAi: exampleAi, fetch: ai.fetch })
  await saveLook(engine, warm, 9, 3 * dayMs, true)
  expect(await suggestionAfterTwoChecks(engine)).toMatchObject({ name: 'New style', description: '' })
  expect(ai.requests).toEqual([])
})

test('a suggested name and description only use the tags of items that are not private', async () => {
  const engine = await open()
  await saveLook(engine, { ...warm, tags: ['ceramic', 'warm', 'divorce lawyer'] }, 8, 3 * dayMs, true)
  await saveLook(engine, { ...warm, tags: ['ceramic', 'warm'] }, 2, dayMs)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  expect(suggestion.items).toHaveLength(10)
  expect(suggestion).toMatchObject({ name: 'Ceramic warm', description: 'Often tagged ceramic and warm.' })
})

test('an open suggestion forgets the words of an item that becomes private', async () => {
  const engine = await open()
  await saveLook(engine, warm, 8, 3 * dayMs, true)
  const [told] = await saveLook(engine, { ...warm, tags: ['custody', ...warm.tags] }, 2, dayMs)
  const before = (await suggestionAfterTwoChecks(engine))!
  expect(before.description).toContain('custody')
  await engine.update(told, { tags: warm.tags, isPrivate: true })
  const other = before.items.find((item) => !item.isPrivate && item.id !== told)!
  await engine.update(other.id, { tags: warm.tags })
  const after = (await engine.styleSuggestion())!
  expect(after.id).toBe(before.id)
  expect(`${after.name} ${after.description}`).not.toMatch(/custody/i)
})

test('without tags, a vivid shared color is enough and grey screenshots are not', async () => {
  const engine = await open()
  await saveLook(engine, { tags: [], color: [200, 90, 40] }, 9, 3 * dayMs)
  now = start
  await saveLook(engine, { tags: [], color: [120, 120, 120] }, 20, 3 * dayMs)
  const suggestion = (await suggestionAfterTwoChecks(engine))!
  expect(suggestion.items).toHaveLength(9)
  expect(suggestion.description).toBe('')
  expect(suggestion.name).toMatch(/orange/i)
})

test('looking for groups in a full library stays quick', { retry: 4, timeout: 120_000 }, async () => {
  const engine = await open()
  await saveLook(engine, warm, 200, 9 * dayMs)
  await saveLook(engine, neon, 250, 9 * dayMs)
  const started = performance.now()
  await engine.styleSuggestion()
  expect(performance.now() - started).toBeLessThan(1500)
})
