import { describe, expect, it } from 'vitest'
import type { Placement } from '@shared/types'
import { nearestInView, placeBeside } from '@/boards/geometry'
import { clock, fileKind, playedFraction, secondsAt, sizeText } from '@/ui/format'

describe('player timing', () => {
  it('uses the saved length when the file does not know its own', () => {
    expect(playedFraction(4.5, Infinity, 18_000)).toBe(0.25)
    expect(playedFraction(4.5, NaN, 18_000)).toBe(0.25)
    expect(secondsAt(0.5, Infinity, 18_000)).toBe(9)
  })

  it('prefers the length the file reports', () => {
    expect(playedFraction(5, 10, 18_000)).toBe(0.5)
    expect(secondsAt(0.5, 10, 18_000)).toBe(5)
  })

  it('stays inside the recording', () => {
    expect(playedFraction(30, 10, 0)).toBe(1)
    expect(playedFraction(3, Infinity, 0)).toBe(0)
    expect(secondsAt(1.4, 10, 0)).toBe(10)
    expect(secondsAt(-1, 10, 0)).toBe(0)
  })

  it('writes times as minutes and seconds', () => {
    expect(clock(0)).toBe('0:00')
    expect(clock(18_400)).toBe('0:18')
    expect(clock(125_000)).toBe('2:05')
  })
})

describe('file words', () => {
  it('names the kind from the type, then from the ending', () => {
    expect(fileKind({ mime: 'application/pdf', fileName: 'brief.pdf' })).toBe('PDF')
    expect(fileKind({ mime: 'font/otf', fileName: 'Canela.otf' })).toBe('Font')
    expect(fileKind({ mime: 'application/octet-stream', fileName: 'scene.blend' })).toBe('BLEND file')
    expect(fileKind({ mime: '', fileName: 'README' })).toBe('File')
  })

  it('writes sizes in the nearest unit', () => {
    expect(sizeText(482)).toBe('482 bytes')
    expect(sizeText(482_113)).toBe('482 KB')
    expect(sizeText(1_284_000_000)).toBe('1.3 GB')
  })
})

describe('videos playing on a board', () => {
  const at = (itemId: string, x: number, y: number): Placement => ({ itemId, x, y, w: 100, h: 100, z: 1 })

  it('plays only what is in view', () => {
    const playing = nearestInView([at('in', 100, 100), at('off', 5000, 100)], { x: 0, y: 0, z: 1 }, 1000, 800, 12)
    expect(playing.map(p => p.itemId)).toEqual(['in'])
  })

  it('follows the camera when the board is moved or zoomed', () => {
    const pieces = [at('in', 100, 100), at('off', 5000, 100)]
    expect(nearestInView(pieces, { x: -4800, y: 0, z: 1 }, 1000, 800, 12).map(p => p.itemId)).toEqual(['off'])
    expect(nearestInView(pieces, { x: 0, y: 0, z: 0.1 }, 1000, 800, 12).map(p => p.itemId).sort()).toEqual(['in', 'off'])
  })

  it('keeps the ones nearest the middle when there are too many', () => {
    const row = Array.from({ length: 20 }, (_, index) => at(`v${index}`, index * 110, 0))
    const playing = nearestInView(row, { x: 0, y: 0, z: 0.4 }, 1000, 800, 12).map(p => p.itemId)
    expect(playing).toHaveLength(12)
    expect(playing).toContain('v11')
    expect(playing).not.toContain('v0')
    expect(playing).not.toContain('v19')
  })

  it('puts a save added from the library beside what is there, on top', () => {
    expect(placeBeside([{ ...at('a', 10, 20), z: 4 }], 'b', { w: 50, h: 60 })).toEqual({ itemId: 'b', x: 150, y: 20, w: 50, h: 60, z: 5 })
    expect(placeBeside([], 'b', { w: 50, h: 60 })).toMatchObject({ x: 0, y: 0, z: 1 })
  })
})
