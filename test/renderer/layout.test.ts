import { describe, expect, it } from 'vitest'
import type { Item } from '@shared/types'
import { GAP, MUSIC_CAPTION, SOUND_WAVE, layoutMasonry, tileKind } from '@/library/layout'

function item(patch: Partial<Item>): Item {
  return {
    id: 'a', type: 'image', title: 'A title', note: '', aiSummary: '', readableText: '', tags: [], colorsByDominance: [], url: '', source: '', artist: '',
    image: '', thumb: '', width: 0, height: 0, createdAt: 0, ai: 'ready', aiError: '', boardIds: [], styleIds: [], media: '', mime: '', fileName: '',
    sizeBytes: 0, durationMs: 0, waveform: [], pages: [], component: null, isPrivate: false, binnedAt: null, ...patch
  }
}

const picture = (width: number, height: number) => item({ thumb: 'media://thumb/a', image: 'media://item/a', width, height })

describe('tileKind', () => {
  it('shows a video or a sound as itself even when the engine gave no poster', () => {
    expect(tileKind(item({ type: 'video', thumb: '' }))).toBe('video')
    expect(tileKind(item({ type: 'sound', thumb: '' }))).toBe('sound')
  })

  it('shows components, colours and previewed files as pictures', () => {
    for (const type of ['component', 'colour', 'file'] as const) expect(tileKind({ ...picture(480, 360), type })).toBe('picture')
  })

  it('shows a file without a preview by name, and a link without a picture as a link', () => {
    expect(tileKind(item({ type: 'file', fileName: 'brief.pdf' }))).toBe('file')
    expect(tileKind(item({ type: 'link' }))).toBe('link')
  })
})

describe('layoutMasonry', () => {
  it('uses two columns at the narrowest window and more as it widens', () => {
    expect(layoutMasonry([], 472).columns).toBe(2)
    expect(layoutMasonry([], 1168).columns).toBe(5)
  })

  it('puts each tile in the shortest column', () => {
    const { boxes } = layoutMasonry([picture(100, 300), picture(100, 100), picture(100, 100)], 416)
    expect(boxes.map(box => box.x)).toEqual([0, 216, 216])
    expect(boxes[2].y).toBe(200 + GAP)
  })

  it('keeps a video without a poster at widescreen height and a sound at a fixed height', () => {
    const { boxes } = layoutMasonry([item({ type: 'video' }), item({ type: 'sound' })], 416)
    expect(boxes[0].h).toBe(Math.round(200 * 9 / 16))
    expect(boxes[1].h).toBe(SOUND_WAVE + MUSIC_CAPTION)
  })

  it('leaves the first row of the reserved columns free and starts tiles beside or below it', () => {
    const { boxes, height } = layoutMasonry([picture(100, 100), picture(100, 100), picture(100, 100)], 632, { columns: 2, height: 232 })
    expect(boxes[0]).toMatchObject({ x: 432, y: 0 })
    expect(boxes[1]).toMatchObject({ x: 432, y: 200 + GAP })
    expect(boxes[2]).toMatchObject({ x: 0, y: 232 + GAP })
    expect(height).toBe(232 + GAP + 200)
  })

  it('never reserves more columns than exist', () => {
    const { boxes } = layoutMasonry([picture(100, 100)], 416, { columns: 5, height: 100 })
    expect(boxes[0].y).toBe(100 + GAP)
  })
})
