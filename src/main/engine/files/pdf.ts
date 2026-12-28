import { setImmediate as nextTurn } from 'node:timers/promises'
import { inflateSync, constants } from 'node:zlib'
import { PdfFont } from './pdf-font'
import { PdfName, PdfOperator, PdfRef, PdfSyntax, PdfText, type PdfDict, type PdfValue } from './pdf-syntax'

interface PdfObject {
  value: PdfValue | undefined
  streamAt: number
}

type Matrix = [number, number, number, number, number, number]

const maxInflatedBytes = 20 * 1024 * 1024
const maxPages = 2000
const maxFormDepth = 4
const stepsBetweenPauses = 5000
const wordGap = 0.15
const leastReadable = 0.9
const identity: Matrix = [1, 0, 0, 1, 0, 0]
const readableLetters = /[\p{L}\p{M}\p{N}\p{P}\p{S}\s]/gu

export async function textOfPdf(bytes: Uint8Array, maxLength: number): Promise<string> {
  const document = new PdfDocument(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1'))
  if (document.isEncrypted) return ''
  let text = ''
  for (const page of document.pages()) {
    text += `${await document.textOfPage(page)}\n`
    if (text.length > maxLength) break
    await nextTurn()
  }
  const trimmed = text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  const readable = trimmed.match(readableLetters)?.length ?? 0
  return readable >= trimmed.length * leastReadable ? trimmed : ''
}

class PdfDocument {
  readonly isEncrypted: boolean
  private readonly objects = new Map<number, PdfObject>()
  private readonly fonts = new Map<PdfDict, PdfFont>()
  private inflatedBytes = 0
  private steps = 0

  constructor(private readonly source: string) {
    const objectStart = /(?<!\d)(\d{1,10})\s{1,9}\d{1,5}\s{1,9}obj\b/g
    for (let found = objectStart.exec(source); found; found = objectStart.exec(source)) {
      const object = this.objectAt(found.index + found[0].length)
      this.objects.set(Number(found[1]), object)
      if (object.streamAt) objectStart.lastIndex = this.streamEnd(object)
    }
    this.isEncrypted = /\/Encrypt\s+\d+\s+\d+\s+R/.test(source)
    if (this.isEncrypted) return
    for (const object of [...this.objects.values()]) {
      if (object.value instanceof Map && nameIn(object.value, 'Type') === 'ObjStm') this.unpack(object.value, this.contents(object))
    }
  }

  pages(): PdfDict[] {
    const catalog = [...this.objects.values()].findLast(({ value }) => value instanceof Map && nameIn(value, 'Type') === 'Catalog')
    const root = catalog?.value instanceof Map ? this.dict(catalog.value.get('Pages')) : null
    const pages: PdfDict[] = []
    const seen = new Set<PdfDict>()
    const collect = (node: PdfDict, inherited: PdfValue | undefined) => {
      if (seen.has(node) || pages.length >= maxPages) return
      seen.add(node)
      const resources = node.get('Resources') ?? inherited
      const kids = this.value(node.get('Kids'))
      if (!Array.isArray(kids)) {
        pages.push(new Map(node).set('Resources', resources ?? null))
        return
      }
      for (const kid of kids) {
        const child = this.dict(kid)
        if (child) collect(child, resources)
      }
    }
    if (root) collect(root, undefined)
    return pages
  }

  async textOfPage(page: PdfDict): Promise<string> {
    const contents = this.value(page.get('Contents'))
    const parts = Array.isArray(contents) ? contents : [page.get('Contents')]
    const written = new PageText()
    await this.readContent(parts.map((part) => this.stream(part)).join('\n'), this.dict(page.get('Resources')), identity, written, 0)
    return written.text
  }

  private async readContent(content: string, resources: PdfDict | null, outer: Matrix, written: PageText, depth: number): Promise<void> {
    const syntax = new PdfSyntax(content)
    const saved: Matrix[] = []
    let operands: PdfValue[] = []
    let page = outer
    let line = identity
    let place = identity
    let font: PdfFont | null = null
    let size = 0
    let leading = 0
    let letterSpace = 0
    let wordSpace = 0
    let stretch = 1

    const moveLine = (x: number, y: number) => (place = line = multiply([1, 0, 0, 1, x, y], line))
    const write = (bytes: string) => {
      if (!font) return
      for (const glyph of font.glyphs(bytes)) {
        const advance = (glyph.width * size + letterSpace + (glyph.isSpace ? wordSpace : 0)) * stretch
        const before = multiply(place, page)
        place = multiply([1, 0, 0, 1, advance, 0], place)
        written.add(glyph.text, before, multiply(place, page), size)
      }
    }

    for (let token = syntax.next(); token !== undefined; token = syntax.next()) {
      if (++this.steps % stepsBetweenPauses === 0) await nextTurn()
      if (!(token instanceof PdfOperator)) {
        operands.push(token)
        continue
      }
      const numbers = operands.map((operand) => (typeof operand === 'number' ? operand : 0))
      const [first] = operands
      switch (token.name) {
        case 'q': saved.push(page); break
        case 'Q': page = saved.pop() ?? page; break
        case 'cm': if (numbers.length === 6) page = multiply(numbers as Matrix, page); break
        case 'BT': place = line = identity; break
        case 'Tm': if (numbers.length === 6) place = line = numbers as Matrix; break
        case 'Td': moveLine(numbers[0] ?? 0, numbers[1] ?? 0); break
        case 'TD': leading = -(numbers[1] ?? 0); moveLine(numbers[0] ?? 0, numbers[1] ?? 0); break
        case 'T*': moveLine(0, -leading); break
        case 'TL': leading = numbers[0] ?? 0; break
        case 'Tc': letterSpace = numbers[0] ?? 0; break
        case 'Tw': wordSpace = numbers[0] ?? 0; break
        case 'Tz': stretch = (numbers[0] ?? 100) / 100; break
        case 'Tf': {
          size = numbers[1] ?? 0
          font = first instanceof PdfName ? this.font(resources, first.name) : null
          break
        }
        case 'Tj': if (first instanceof PdfText) write(first.bytes); break
        case "'":
        case '"': {
          moveLine(0, -leading)
          const text = operands.at(-1)
          if (text instanceof PdfText) write(text.bytes)
          break
        }
        case 'TJ': {
          for (const part of Array.isArray(first) ? first : []) {
            if (part instanceof PdfText) write(part.bytes)
            else if (typeof part === 'number') place = multiply([1, 0, 0, 1, (-part / 1000) * size * stretch, 0], place)
          }
          break
        }
        case 'BI': {
          const end = /\sEI(?=\s|$)/g
          end.lastIndex = syntax.at
          syntax.at = end.exec(content) ? end.lastIndex : content.length
          break
        }
        case 'Do': {
          const forms = resources && this.dict(resources.get('XObject'))
          const reference = first instanceof PdfName ? forms?.get(first.name) : undefined
          const form = this.dict(reference)
          if (!form || depth >= maxFormDepth || nameIn(form, 'Subtype') !== 'Form') break
          const matrix = this.value(form.get('Matrix'))
          const placed = Array.isArray(matrix) && matrix.length === 6 && matrix.every((entry) => typeof entry === 'number') ? (matrix as Matrix) : identity
          await this.readContent(this.stream(reference), this.dict(form.get('Resources')) ?? resources, multiply(placed, page), written, depth + 1)
          break
        }
      }
      operands = []
    }
  }

  private font(resources: PdfDict | null, name: string): PdfFont | null {
    const dict = this.dict(resources && this.dict(resources.get('Font'))?.get(name))
    if (!dict) return null
    let font = this.fonts.get(dict)
    if (!font) {
      font = new PdfFont(dict, { value: (value) => this.value(value), stream: (value) => this.stream(value) })
      this.fonts.set(dict, font)
    }
    return font
  }

  private value(value: PdfValue | undefined): PdfValue | undefined {
    return value instanceof PdfRef ? this.objects.get(value.id)?.value : value
  }

  private dict(value: PdfValue | undefined): PdfDict | null {
    const found = this.value(value)
    return found instanceof Map ? found : null
  }

  private stream(value: PdfValue | undefined): string {
    const object = value instanceof PdfRef ? this.objects.get(value.id) : undefined
    return object?.streamAt ? this.contents(object) : ''
  }

  private objectAt(at: number): PdfObject {
    const syntax = new PdfSyntax(this.source, at)
    const value = syntax.next()
    const start = /\s*stream(\r\n|\n|\r)/y
    start.lastIndex = syntax.at
    return { value, streamAt: value instanceof Map && start.test(this.source) ? start.lastIndex : 0 }
  }

  private streamEnd({ value, streamAt }: PdfObject): number {
    const length = value instanceof Map ? this.value(value.get('Length')) : null
    if (typeof length === 'number' && /^\s*endstream/.test(this.source.slice(streamAt + length, streamAt + length + 20))) return streamAt + length
    const end = this.source.indexOf('endstream', streamAt)
    return end < 0 ? this.source.length : end
  }

  private contents(object: PdfObject): string {
    if (!(object.value instanceof Map)) return ''
    const filter = this.value(object.value.get('Filter'))
    const filters = (Array.isArray(filter) ? filter : [filter]).flatMap((entry) => (entry instanceof PdfName ? [entry.name] : []))
    const written = this.source.slice(object.streamAt, this.streamEnd(object))
    if (!filters.length) return written
    if (filters.length > 1 || !['FlateDecode', 'Fl'].includes(filters[0]) || this.inflatedBytes >= maxInflatedBytes) return ''
    try {
      const inflated = inflateSync(Buffer.from(written, 'latin1'), {
        finishFlush: constants.Z_SYNC_FLUSH,
        maxOutputLength: maxInflatedBytes - this.inflatedBytes
      })
      this.inflatedBytes += inflated.length
      return inflated.toString('latin1')
    } catch {
      return ''
    }
  }

  private unpack(dict: PdfDict, contents: string): void {
    const first = this.value(dict.get('First'))
    if (typeof first !== 'number') return
    const places = contents.slice(0, first).trim().split(/\s+/).map(Number)
    for (let index = 0; index + 1 < places.length; index += 2) {
      if (this.objects.has(places[index])) continue
      this.objects.set(places[index], { value: new PdfSyntax(contents, first + places[index + 1]).next(), streamAt: 0 })
    }
  }
}

class PageText {
  text = ''
  private endedAt: { x: number; y: number } | null = null

  add(text: string, from: Matrix, to: Matrix, size: number): void {
    if (!text) return
    const height = Math.hypot(from[2], from[3]) * size || 1
    const along = Math.hypot(from[0], from[1]) || 1
    if (this.endedAt) {
      const x = from[4] - this.endedAt.x
      const y = from[5] - this.endedAt.y
      const forward = (x * from[0] + y * from[1]) / along
      const aside = Math.abs(x * from[1] - y * from[0]) / along
      if (aside > height * 0.5) this.text += '\n'
      else if (Math.abs(forward) > height * wordGap && !/\s$/.test(this.text)) this.text += ' '
    }
    this.text += text
    this.endedAt = { x: to[4], y: to[5] }
  }
}

function nameIn(dict: PdfDict, key: string): string {
  const value = dict.get(key)
  return value instanceof PdfName ? value.name : ''
}

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5]
  ]
}
