import { expect, test } from 'vitest'
import { commentLine, commentsIn, hidesTheSame, readMarks, type Mark } from '@shared/marks'
import { change, redo, startHistory, undo, worthKeeping } from '@/markup/history'
import { boundsOf, drawnMark, fitPicture, handlesOf, inPaintOrder, isTooSmall, moved, numbersOf, recolored, resized, shapesOf, styleFor } from '@/markup/shapes'
import { breakLines } from '@/markup/words'

const picture = { width: 1000, height: 600 }
const style = styleFor(picture)
const draw = (kind: 'arrow' | 'box' | 'pen' | 'highlight' | 'hide', trail: [number, number][], isEven = false) =>
  drawnMark(kind, 'm', 'red', trail.map(([x, y]) => ({ x, y })), isEven, style, picture)
const pin = (id: string, text = '', x = 100): Mark => ({ id, color: 'red', kind: 'comment', at: { x, y: 60 }, text, size: 14 })
const label: Extract<Mark, { kind: 'text' }> = { id: 't', color: 'red', kind: 'text', at: { x: 100, y: 100 }, text: 'Move\nup', size: 20, lines: ['Move', 'up'], width: 50 }

test('an arrow is one line with a head that never grows past it', () => {
  const [long] = shapesOf(draw('arrow', [[100, 100], [300, 100]]))
  const reach = style.head * Math.cos(0.5)
  expect(long).toMatchObject({ stroke: '#e0342b', line: style.line })
  expect('path' in long && long.path).toContain(`M${Math.round((300 - reach) * 100) / 100} `)
  const [short] = shapesOf(draw('arrow', [[100, 100], [104, 100]]))
  const xs = ('path' in short ? short.path.match(/[ML]([\d.]+)/g)! : []).map((part) => Number(part.slice(1)))
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(100)
})

test('a highlight is see-through and can not be black, so nothing under it is covered', () => {
  const mark = draw('highlight', [[10, 10], [50, 30]])
  expect(shapesOf(mark)[0]).toMatchObject({ opacity: expect.any(Number), fill: '#e0342b' })
  expect((shapesOf(mark)[0] as { opacity: number }).opacity).toBeLessThan(0.5)
  expect(recolored(mark, 'black')).toBe(mark)
  expect(recolored(mark, 'blue').color).toBe('blue')
  expect(shapesOf(draw('box', [[10, 10], [50, 30]]))[0]).not.toHaveProperty('fill')
})

test('a hidden part is solid black, on whole pixels, and lies under every other mark', () => {
  const mark = draw('hide', [[10.4, 10.6], [50.1, 30.2]])
  expect(boundsOf(mark)).toEqual({ x: 10, y: 10, width: 41, height: 21 })
  expect(shapesOf(mark)).toEqual([{ path: 'M10 10L51 10L51 31L10 31Z', fill: '#000000' }])
  expect(recolored(mark, 'red')).toBe(mark)
  expect(draw('hide', [[10, 10], [60, 40]])).toMatchObject({ color: 'black' })
  expect(boundsOf(moved(mark, 3.4, -99, picture))).toEqual({ x: 13, y: 0, width: 41, height: 21 })
  expect(boundsOf(resized(mark, 'se', { x: 80.2, y: 70.7 }, false, picture))).toEqual({ x: 10, y: 10, width: 71, height: 61 })
  expect(boundsOf(draw('hide', [[990.5, 590.5], [4000, 4000]]))).toEqual({ x: 990, y: 590, width: 10, height: 10 })
  for (const at of [[10, 10], [1000, 600], [0, 0], [999.9, 0.1]] as [number, number][]) expect(readMarks([draw('hide', [at, at])], picture)).toHaveLength(1)
  expect(inPaintOrder([pin('c'), mark, draw('pen', [[1, 1]])]).map(({ kind }) => kind)).toEqual(['hide', 'comment', 'pen'])
})

test('hidden parts are the same whatever their order and the marks around them', () => {
  const [one, other] = [draw('hide', [[10, 10], [60, 40]]), { ...draw('hide', [[100, 10], [160, 40]]), id: 'other' }]
  expect(hidesTheSame([one, pin('c'), other], [other, one])).toBe(true)
  expect(hidesTheSame([one], [moved(one, 1, 0, picture)])).toBe(false)
  expect(hidesTheSame([one], [])).toBe(false)
})

test('Shift draws square boxes and straight arrows that stay on the picture', () => {
  expect(boundsOf(draw('box', [[900, 100], [980, 400]], true))).toEqual({ x: 900, y: 100, width: 100, height: 100 })
  expect(boundsOf(draw('box', [[300, 300], [250, 280]], true))).toEqual({ x: 250, y: 250, width: 50, height: 50 })
  expect(draw('arrow', [[100, 100], [300, 110]], true)).toMatchObject({ to: { x: 300, y: 100 } })
  expect(draw('arrow', [[100, 100], [210, 190]], true)).toMatchObject({ to: { x: 200, y: 200 } })
})

test('drawing past the edge ends at the edge, and a slip of the hand draws nothing', () => {
  expect(boundsOf(draw('box', [[10, 10], [-40, 9000]]))).toEqual({ x: 0, y: 10, width: 10, height: 590 })
  expect(isTooSmall(draw('box', [[10, 10], [12, 12]]), style)).toBe(true)
  expect(isTooSmall(draw('arrow', [[10, 10], [10, 90]]), style)).toBe(false)
  expect(isTooSmall(draw('pen', [[10, 10]]), style)).toBe(false)
})

test('marks move as a whole and stop at the edges', () => {
  expect(boundsOf(moved(draw('box', [[10, 10], [60, 40]]), -100, 5, picture))).toEqual({ x: 0, y: 15, width: 50, height: 30 })
  const line = moved(draw('pen', [[900, 500], [990, 590]]), 50, 50, picture)
  expect(line).toMatchObject({ points: [{ x: 910, y: 510 }, { x: 1000, y: 600 }] })
  expect(moved(pin('c'), 5000, 0, picture)).toMatchObject({ at: { x: 1000, y: 60 } })
})

test('handles resize from the other side, pins have none', () => {
  const box = draw('box', [[100, 100], [200, 200]])
  expect(boundsOf(resized(box, 'nw', { x: 50, y: 150 }, false, picture))).toEqual({ x: 50, y: 150, width: 150, height: 50 })
  expect(boundsOf(resized(box, 'se', { x: 50, y: 50 }, false, picture))).toEqual({ x: 50, y: 50, width: 50, height: 50 })
  expect(resized(draw('arrow', [[0, 0], [100, 100]]), 'from', { x: 20, y: 30 }, false, picture)).toMatchObject({ from: { x: 20, y: 30 }, to: { x: 100, y: 100 } })
  expect(resized(draw('pen', [[100, 100], [150, 200], [200, 100]]), 'se', { x: 300, y: 300 }, false, picture)).toMatchObject({ points: [{ x: 100, y: 100 }, { x: 200, y: 300 }, { x: 300, y: 100 }] })
  expect(resized(draw('pen', [[100, 100], [100, 200]]), 'se', { x: 300, y: 300 }, false, picture)).toMatchObject({ points: [{ x: 100, y: 100 }, { x: 100, y: 300 }] })
  expect(resized(label, 'se', { x: 200, y: 110 }, false, picture)).toMatchObject({ size: 40, width: 100, lines: ['Move', 'up'], at: { x: 100, y: 100 } })
  expect(handlesOf(pin('c'))).toEqual([])
  expect(handlesOf(label).map(({ name }) => name)).toEqual(['se'])
})

test('comments are numbered in order, without a gap after one is deleted', () => {
  const marks = [pin('one', 'First'), draw('box', [[0, 0], [50, 50]]), pin('two', ' Second\n line ', 500), pin('three')]
  expect([...numbersOf(marks)]).toEqual([['one', 1], ['two', 2], ['three', 3]])
  expect(numbersOf(marks.slice(1)).get('two')).toBe(1)
  expect(commentsIn(marks, 1, picture).map(({ number }) => number)).toEqual([1, 2])
  expect(commentLine(commentsIn(marks, 1, picture)[1], true)).toBe('Comment 2 on picture 2, 50% across, 10% down: Second line')
  expect(shapesOf(pin('two'), 12).at(-1)).toMatchObject({ words: '12' })
})

test('undo and redo step through changes, and typing is one step', () => {
  const [a, b] = [pin('a'), pin('b')]
  let history = change(startHistory([]), [a])
  for (const text of ['h', 'he', 'hey']) history = change(history, [{ ...a, text } as Mark], 'comment:a')
  history = change(history, [{ ...a, text: 'hey' } as Mark, b])
  expect(history.past).toHaveLength(3)
  history = undo(undo(history))
  expect(history.marks).toEqual([a])
  history = redo(history)
  expect(history.marks).toEqual([{ ...a, text: 'hey' }])
  history = change(undo(history), [b])
  expect(redo(history).marks).toEqual([b])
  expect(undo(undo(undo(history))).marks).toEqual([])
})

test('text that is taken back leaves no step and is not kept', () => {
  const empty = { ...label, text: '  ', lines: ['  '] }
  const started = change(startHistory([]), [empty], 'text:t')
  expect(worthKeeping(started.marks)).toEqual([])
  expect(change(started, [], 'text:t')).toMatchObject({ marks: [], past: [] })
})

test('text breaks between words, inside long ones, and where the person did', () => {
  const measure = (words: string) => [...words].length
  expect(breakLines('move this up', 9, measure)).toEqual(['move this', 'up'])
  expect(breakLines('a\n\nbcdefgh', 3, measure)).toEqual(['a', '', 'bcd', 'efg', 'h'])
  expect(breakLines('ab 👩‍👩‍👧👩‍👩‍👧', 8, measure)).toEqual(['ab', '👩‍👩‍👧', '👩‍👩‍👧'])
  expect(breakLines('', 5, measure)).toEqual([''])
})

test('a picture opens whole, and a long page opens at its top', () => {
  const pad = { x: 20, top: 10, bottom: 50 }
  expect(fitPicture({ width: 400, height: 200 }, { width: 840, height: 460 }, pad)).toEqual({ z: 1, x: 220, y: 110 })
  expect(fitPicture({ width: 1600, height: 800 }, { width: 840, height: 860 }, pad)).toEqual({ z: 0.5, x: 20, y: 210 })
  expect(fitPicture({ width: 1600, height: 16000 }, { width: 840, height: 860 }, pad)).toEqual({ z: 0.5, x: 20, y: 10 })
})

test('lines and pins grow with the picture', () => {
  expect(styleFor({ width: 180, height: 150 }).line).toBe(2)
  expect(styleFor({ width: 2880, height: 1800 }).line).toBeGreaterThan(styleFor({ width: 1440, height: 900 }).line)
  expect(styleFor({ width: 1200, height: 30_000 }).line).toBeLessThan(10)
})
