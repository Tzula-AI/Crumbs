export type PdfDict = Map<string, PdfValue>
export type PdfValue = number | null | PdfName | PdfText | PdfRef | PdfOperator | PdfValue[] | PdfDict

export class PdfName {
  constructor(readonly name: string) {}
}

export class PdfText {
  constructor(readonly bytes: string) {}
}

export class PdfRef {
  constructor(readonly id: number) {}
}

export class PdfOperator {
  constructor(readonly name: string) {}
}

const maxDepth = 50
const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }

export class PdfSyntax {
  constructor(
    private readonly source: string,
    public at = 0
  ) {}

  next(depth = 0): PdfValue | undefined {
    if (depth > maxDepth) throw new Error('This PDF is nested too deeply.')
    this.skipSpace()
    const { source, at } = this
    const character = source[at]
    if (character === undefined) return undefined
    if (character === '/') {
      const written = this.match(/\/[^\s()<>[\]{}/%]*/y)!
      return new PdfName(written.slice(1).replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))))
    }
    if (character === '(') return this.literalText()
    if (source.startsWith('<<', at)) return this.dict(depth)
    if (character === '<') {
      const digits = this.match(/<[^>]*>?/y)!.replace(/[^0-9a-f]/gi, '')
      return new PdfText(digits.replace(/..?/g, (pair) => String.fromCharCode(parseInt(pair.padEnd(2, '0'), 16))))
    }
    if (character === '[') return this.list(depth)
    const reference = this.match(/\d{1,10}\s{1,9}\d{1,5}\s{1,9}R(?![^\s()<>[\]{}/%])/y)
    if (reference) return new PdfRef(parseInt(reference, 10))
    const number = this.match(/[+-]*(\d+\.?\d*|\.\d+)/y)
    if (number) return Number(number.replace(/^[+-]*(?=[+-])/, ''))
    const word = this.match(/[^\s()<>[\]{}/%]+/y)
    if (word) return word === 'null' ? null : new PdfOperator(word)
    this.at = source.startsWith('>>', at) ? at + 2 : at + 1
    return new PdfOperator(source.slice(at, this.at))
  }

  private dict(depth: number): PdfDict {
    this.at += 2
    const dict: PdfDict = new Map()
    for (;;) {
      const key = this.next(depth + 1)
      if (!(key instanceof PdfName)) return dict
      const value = this.next(depth + 1)
      if (value === undefined || (value instanceof PdfOperator && value.name === '>>')) return dict
      dict.set(key.name, value)
    }
  }

  private list(depth: number): PdfValue[] {
    this.at++
    const list: PdfValue[] = []
    for (;;) {
      const value = this.next(depth + 1)
      if (value === undefined || (value instanceof PdfOperator && value.name === ']')) return list
      list.push(value)
    }
  }

  private literalText(): PdfText {
    let text = ''
    let open = 1
    this.at++
    while (this.at < this.source.length) {
      const character = this.source[this.at++]
      if (character === '\\') {
        const octal = this.match(/[0-7]{1,3}/y)
        if (octal) text += String.fromCharCode(parseInt(octal, 8) & 0xff)
        else if (!this.match(/\r\n?|\n/y)) {
          const escaped = this.source[this.at++] ?? ''
          text += escapes[escaped] ?? escaped
        }
        continue
      }
      if (character === '(') open++
      if (character === ')' && --open === 0) break
      text += character
    }
    return new PdfText(text)
  }

  private skipSpace(): void {
    this.match(/(?:[\s\0]+|%[^\r\n]*)*/y)
  }

  private match(pattern: RegExp): string | null {
    pattern.lastIndex = this.at
    const found = pattern.exec(this.source)?.[0]
    if (found === undefined) return null
    this.at += found.length
    return found
  }
}
