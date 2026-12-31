import type { Size } from '@shared/capture'
import type { Mark } from '@shared/marks'
import { fontOf } from './shapes'

type TextMark = Extract<Mark, { kind: 'text' }>
type Measure = (words: string) => number

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
let ruler: CanvasRenderingContext2D | null = null

export function useMarkFont(pen: CanvasRenderingContext2D, size: number): void {
  pen.font = fontOf(size)
  pen.letterSpacing = '0px'
  pen.fontKerning = 'normal'
  pen.textRendering = 'geometricPrecision'
}

export function measureAt(size: number): Measure {
  const pen = (ruler ??= document.createElement('canvas').getContext('2d')!)
  useMarkFont(pen, size)
  return (words) => pen.measureText(words).width
}

export function breakLines(text: string, limit: number, measure: Measure): string[] {
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = []
    let line = ''
    for (const word of paragraph.split(' ')) {
      const longer = line ? `${line} ${word}` : word
      if (measure(longer) <= limit) {
        line = longer
        continue
      }
      if (line) lines.push(line)
      line = ''
      for (const { segment } of letters.segment(word)) {
        if (line && measure(line + segment) > limit) {
          lines.push(line)
          line = ''
        }
        line += segment
      }
    }
    return [...lines, line]
  })
}

export const roomForText = ({ at, size }: Pick<TextMark, 'at' | 'size'>, picture: Size) => Math.max(size * 3, picture.width - at.x - size * 0.25)

export function withWords(mark: TextMark, text: string, picture: Size): TextMark {
  const measure = measureAt(mark.size)
  const lines = breakLines(text, roomForText(mark, picture), measure)
  return { ...mark, text, lines, width: Math.max(...lines.map(measure), mark.size * 0.5) }
}
