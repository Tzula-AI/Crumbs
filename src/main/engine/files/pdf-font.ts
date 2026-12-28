import { PdfName, PdfSyntax, PdfText, PdfOperator, type PdfDict, type PdfValue } from './pdf-syntax'

export interface Glyph {
  text: string
  width: number
  isSpace: boolean
}

interface FontParts {
  value(value: PdfValue | undefined): PdfValue | undefined
  stream(value: PdfValue | undefined): string
}

const maxMappedRange = 0xffff
const glyphNames: Record<string, string> = {
  space: ' ', period: '.', comma: ',', colon: ':', semicolon: ';', hyphen: '-', endash: '–', emdash: '—', quoteright: '’', quoteleft: '‘',
  quotedblleft: '“', quotedblright: '”', quotesingle: "'", quotedbl: '"', parenleft: '(', parenright: ')', bracketleft: '[', bracketright: ']',
  slash: '/', exclam: '!', question: '?', percent: '%', ampersand: '&', at: '@', plus: '+', equal: '=', asterisk: '*', underscore: '_',
  numbersign: '#', dollar: '$', bullet: '•', ellipsis: '…', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', dotlessi: 'ı', germandbls: 'ß',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9'
}
const accents: Record<string, string> = {
  acute: '\u0301', grave: '\u0300', circumflex: '\u0302', dieresis: '\u0308', tilde: '\u0303', ring: '\u030a', cedilla: '\u0327', caron: '\u030c'
}
const windowsLetters = new TextDecoder('windows-1252')

export class PdfFont {
  private readonly texts = new Map<number, string>()
  private readonly widths = new Map<number, number>()
  private readonly usualWidth: number
  private readonly isComposite: boolean
  private codeBytes = 1

  constructor(font: PdfDict, parts: FontParts) {
    const { value } = parts
    const subtype = value(font.get('Subtype'))
    this.isComposite = subtype instanceof PdfName && subtype.name === 'Type0'
    const descendants = value(font.get('DescendantFonts'))
    const inner = Array.isArray(descendants) ? value(descendants[0]) : font
    if (this.isComposite) this.codeBytes = 2
    else this.readEncoding(value(font.get('Encoding')), value)
    this.readCharacterMap(parts.stream(font.get('ToUnicode')))
    const defaultWidth = inner instanceof Map ? value(inner.get('DW')) : null
    this.usualWidth = typeof defaultWidth === 'number' ? defaultWidth : this.isComposite ? 1000 : 500
    if (inner instanceof Map) this.readWidths(inner, value)
  }

  glyphs(bytes: string): Glyph[] {
    const glyphs: Glyph[] = []
    for (let at = 0; at < bytes.length; at += this.codeBytes) {
      const code = codeOf(bytes.slice(at, at + this.codeBytes))
      const text = this.texts.get(code) ?? (this.isComposite ? '' : windowsLetters.decode(Uint8Array.of(code)))
      const isSpace = this.codeBytes === 1 && code === 32
      glyphs.push({ text, width: (this.widths.get(code) ?? this.usualWidth) / 1000, isSpace })
    }
    return glyphs
  }

  private readEncoding(encoding: PdfValue | undefined, value: FontParts['value']): void {
    const differences = encoding instanceof Map ? value(encoding.get('Differences')) : null
    if (!Array.isArray(differences)) return
    let code = 0
    for (const entry of differences) {
      if (typeof entry === 'number') code = entry
      else if (entry instanceof PdfName) {
        const text = letterNamed(entry.name)
        if (text) this.texts.set(code, text)
        code++
      }
    }
  }

  private readWidths(font: PdfDict, value: FontParts['value']): void {
    const simple = value(font.get('Widths'))
    const first = value(font.get('FirstChar'))
    if (Array.isArray(simple) && typeof first === 'number') {
      simple.forEach((entry, index) => {
        const width = value(entry)
        if (typeof width === 'number') this.widths.set(first + index, width)
      })
    }
    const composite = value(font.get('W'))
    if (!Array.isArray(composite)) return
    for (let index = 0; index < composite.length; ) {
      const from = value(composite[index])
      const second = value(composite[index + 1])
      if (typeof from !== 'number') return
      if (Array.isArray(second)) {
        second.forEach((width, offset) => typeof width === 'number' && this.widths.set(from + offset, width))
        index += 2
        continue
      }
      const width = value(composite[index + 2])
      if (typeof second !== 'number' || typeof width !== 'number') return
      for (let code = from; code <= Math.min(second, from + maxMappedRange); code++) this.widths.set(code, width)
      index += 3
    }
  }

  private readCharacterMap(source: string): void {
    if (!source) return
    const syntax = new PdfSyntax(source)
    let operands: PdfValue[] = []
    for (let token = syntax.next(); token !== undefined; token = syntax.next()) {
      if (!(token instanceof PdfOperator)) {
        operands.push(token)
        continue
      }
      if (this.isComposite && token.name === 'endcodespacerange' && operands[0] instanceof PdfText) this.codeBytes = operands[0].bytes.length || 1
      if (token.name === 'endbfchar') {
        for (let index = 0; index + 1 < operands.length; index += 2) this.map(operands[index], operands[index + 1], 0)
      }
      if (token.name === 'endbfrange') {
        for (let index = 0; index + 2 < operands.length; index += 3) this.mapRange(operands[index], operands[index + 1], operands[index + 2])
      }
      operands = []
    }
  }

  private mapRange(first: PdfValue, last: PdfValue, target: PdfValue): void {
    if (!(first instanceof PdfText) || !(last instanceof PdfText)) return
    const length = Math.min(codeOf(last.bytes) - codeOf(first.bytes), maxMappedRange)
    for (let offset = 0; offset <= length; offset++) {
      if (Array.isArray(target)) this.map(first, target[offset], 0, offset)
      else this.map(first, target, offset, offset)
    }
  }

  private map(code: PdfValue, target: PdfValue | undefined, targetOffset: number, codeOffset = 0): void {
    if (!(code instanceof PdfText) || !(target instanceof PdfText) || !target.bytes) return
    const units = target.bytes.match(/[\s\S]{1,2}/g)!.map(codeOf)
    units[units.length - 1] += targetOffset
    this.texts.set(codeOf(code.bytes) + codeOffset, String.fromCharCode(...units))
  }
}

function codeOf(bytes: string): number {
  let code = 0
  for (let index = 0; index < bytes.length; index++) code = code * 256 + bytes.charCodeAt(index)
  return code
}

function letterNamed(name: string): string {
  if (name.length === 1) return name
  if (glyphNames[name]) return glyphNames[name]
  const unicode = /^(?:uni|u)([0-9A-F]{4,6})$/.exec(name)
  if (unicode) return String.fromCodePoint(Math.min(parseInt(unicode[1], 16), 0x10ffff))
  const accented = accents[name.slice(1)]
  return accented ? (name[0] + accented).normalize('NFC') : ''
}
