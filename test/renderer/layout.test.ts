import { describe, expect, it } from 'vitest'
import type { Item } from '@shared/types'
import { GAP, MUSIC_CAPTION, SOUND_WAVE, fadesInto, fitPicture, hasOwnTitle, layoutMasonry, linkLabel, pageTitlesNotOwn, tileKind } from '@/library/layout'

function item(patch: Partial<Item>): Item {
  return {
    id: 'a', type: 'image', title: 'A title', note: '', aiSummary: '', readableText: '', soundWords: [], tags: [], colorsByDominance: [], url: '', source: '', artist: '',
    image: '', thumb: '', width: 0, height: 0, createdAt: 0, ai: 'ready', aiError: '', boardIds: [], styleIds: [], media: '', mime: '', fileName: '',
    sizeBytes: 0, durationMs: 0, waveform: [], pages: [], comments: [], component: null, isPrivate: false, hidesPart: false, isBeingMarked: false, hideNotice: null, binnedAt: null, ...patch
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

describe('fitPicture', () => {
  it('shows a small picture at its own size with room around it', () => {
    expect(fitPicture({ width: 120, height: 40 }, 220)).toEqual({ h: 88, pictureW: 120, pictureH: 40, fills: false })
  })

  it('fills the column with a picture that is wide enough', () => {
    expect(fitPicture({ width: 1280, height: 720 }, 220)).toEqual({ h: 124, pictureW: 220, pictureH: 124, fills: true })
    expect(fitPicture({ width: 180, height: 180 }, 220).fills).toBe(true)
  })

  it('shows all of a very tall or very wide picture instead of cropping it', () => {
    const tall = fitPicture({ width: 400, height: 4000 }, 200)
    expect(tall).toMatchObject({ h: 480, pictureH: 480, pictureW: 48, fills: false })
    const wide = fitPicture({ width: 4000, height: 200 }, 200)
    expect(wide).toMatchObject({ h: 64, pictureW: 200, pictureH: 10, fills: false })
    const smallAndTall = fitPicture({ width: 100, height: 2000 }, 200)
    expect(smallAndTall.h).toBe(480)
    expect(smallAndTall.pictureW / smallAndTall.pictureH).toBeCloseTo(100 / 2000, 1)
  })
})

describe('what a tile says', () => {
  it('leaves out a title that several saves took from one page', () => {
    const page = 'https://fernandoak.example/chairs'
    const saves = [{ title: 'Fern & Oak - furniture', url: page }, { title: 'Buy now', url: page }, { title: 'Fern & Oak - furniture', url: page }]
    const pageTitles = pageTitlesNotOwn(saves)
    expect(saves.map(save => hasOwnTitle(save, pageTitles))).toEqual([false, true, false])
  })

  it('keeps the name of an imported file even when two files share it', () => {
    const saves = [{ title: 'harbour', url: '' }, { title: 'harbour', url: '' }]
    const pageTitles = pageTitlesNotOwn(saves)
    expect(saves.map(save => hasOwnTitle(save, pageTitles))).toEqual([true, true])
  })

  it('tells untitled links from one site apart by their address', () => {
    expect(linkLabel({ title: 'example.com', url: 'https://example.com/pricing/teams?plan=2' })).toBe('example.com/pricing/teams?plan=2')
    expect(linkLabel({ title: 'example.com', url: 'https://www.example.com/' })).toBe('example.com')
    expect(linkLabel({ title: '', url: 'https://example.com/a%20b/' })).toBe('example.com/a b')
    expect(linkLabel({ title: 'The grid system', url: 'https://example.com/grid' })).toBe('The grid system')
    expect(linkLabel({ title: 'A note', url: '' })).toBe('A note')
  })

  it('knows which pictures would vanish into a light or a dark page', () => {
    expect(fadesInto('#ffffff')).toBe('light')
    expect(fadesInto('#f4f4f1')).toBe('light')
    expect(fadesInto('#0a0a0a')).toBe('dark')
    expect(fadesInto('#c2643c')).toBeUndefined()
    expect(fadesInto(undefined)).toBeUndefined()
  })
})

describe('layoutMasonry', () => {
  it('uses two columns at the narrowest window and more as it widens', () => {
    expect(layoutMasonry([], 472).columns).toBe(2)
    expect(layoutMasonry([], 1168).columns).toBe(5)
  })

  it('puts each tile in the shortest column', () => {
    const { boxes } = layoutMasonry([picture(400, 1200), picture(400, 400), picture(400, 400)], 416)
    expect(boxes.map(box => box.x)).toEqual([0, 216, 216])
    expect(boxes[2].y).toBe(200 + GAP)
  })

  it('keeps a video without a poster at widescreen height and a sound at a fixed height', () => {
    const { boxes } = layoutMasonry([item({ type: 'video' }), item({ type: 'sound' })], 416)
    expect(boxes[0].h).toBe(Math.round(200 * 9 / 16))
    expect(boxes[1].h).toBe(SOUND_WAVE + MUSIC_CAPTION)
  })

  it('leaves the first row of the reserved columns free and starts tiles beside or below it', () => {
    const { boxes, height } = layoutMasonry([picture(400, 400), picture(400, 400), picture(400, 400)], 632, { columns: 2, height: 232 })
    expect(boxes[0]).toMatchObject({ x: 432, y: 0 })
    expect(boxes[1]).toMatchObject({ x: 432, y: 200 + GAP })
    expect(boxes[2]).toMatchObject({ x: 0, y: 232 + GAP })
    expect(height).toBe(232 + GAP + 200)
  })

  it('never reserves more columns than exist', () => {
    const { boxes } = layoutMasonry([picture(400, 400)], 416, { columns: 5, height: 100 })
    expect(boxes[0].y).toBe(100 + GAP)
  })
})
