export interface HtmlPage {
  meta: Map<string, string>
  title: string
  pictureLink: string
  text: string
}

export const maxPageText = 20_000
const enoughArticleText = 400
const maxTagLength = 100_000
const hiddenContentTags = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'svg', 'iframe', 'title'])
const surroundingTags = new Set(['nav', 'header', 'footer', 'aside', 'form', 'button', 'select', 'dialog'])
const inlineTags = new Set(['a', 'abbr', 'b', 'cite', 'code', 'em', 'i', 'mark', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr'])

const namedEntities = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '•', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥', deg: '°', times: '×', eacute: 'é',
  egrave: 'è', agrave: 'à', ccedil: 'ç', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', ntilde: 'ñ'
}))

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, decimal, hex, name) => {
    if (name) return namedEntities.get(name) ?? whole
    const code = decimal ? Number(decimal) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole
  })
}

export function decodePage(bytes: Uint8Array, contentType: string): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048))
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

export function parseHtml(html: string): HtmlPage {
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
  const page: HtmlPage = { meta: new Map(), title: '', pictureLink: '', text: '' }
  const everything = new TextCollector()
  const article = new TextCollector()
  const tags = new TagReader(html, lower)
  let surroundingDepth = 0
  let articleDepth = 0
  let at = 0

  const addText = (text: string) => {
    if (surroundingDepth) return
    everything.add(text)
    if (articleDepth) article.add(text)
  }

  while (at < html.length && !everything.isFull) {
    const open = html.indexOf('<', at)
    if (open !== at) addText(html.slice(at, open < 0 ? html.length : open))
    if (open < 0) break
    if (html.startsWith('<!--', open)) {
      at = after(html, '-->', open + 4)
      continue
    }
    if (html[open + 1] === '!' || html[open + 1] === '?') {
      at = after(html, '>', open)
      continue
    }
    const isClosing = html[open + 1] === '/'
    const name = tags.nameAt(open + (isClosing ? 2 : 1))
    if (!name) {
      addText('<')
      at = open + 1
      continue
    }
    at = tags.endOf(open)
    if (!inlineTags.has(name)) addText('\n')
    if (surroundingTags.has(name)) surroundingDepth = Math.max(0, surroundingDepth + (isClosing ? -1 : 1))
    if (name === 'article' || name === 'main') articleDepth = Math.max(0, articleDepth + (isClosing ? -1 : 1))
    if (isClosing) continue

    const tag = html.slice(open, at)
    if (name === 'meta') readMeta(tag, page.meta)
    if (name === 'link') page.pictureLink ||= readPictureLink(tag)
    if (hiddenContentTags.has(name) && !tag.endsWith('/>')) {
      const close = lower.indexOf(`</${name}`, at)
      const contentEnd = close < 0 ? html.length : close
      if (name === 'title') page.title ||= decodeEntities(html.slice(at, Math.min(contentEnd, at + 2000))).trim()
      at = close < 0 ? html.length : tags.endOf(close)
    }
  }

  const articleText = article.toString()
  page.text = (articleText.length >= enoughArticleText ? articleText : everything.toString()).slice(0, maxPageText)
  return page
}

class TextCollector {
  private readonly parts: string[] = []
  private length = 0

  get isFull(): boolean {
    return this.length > maxPageText * 4
  }

  add(text: string): void {
    this.parts.push(text)
    if (text !== '\n') this.length += text.length
  }

  toString(): string {
    return decodeEntities(this.parts.join(''))
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
  }
}

class TagReader {
  private quotesAreBalanced = true

  constructor(
    private readonly html: string,
    private readonly lower: string
  ) {}

  nameAt(from: number): string {
    return /^[a-z][a-z0-9:-]*/.exec(this.lower.slice(from, from + 40))?.[0] ?? ''
  }

  endOf(open: number): number {
    if (this.quotesAreBalanced) {
      let quote = ''
      const furthest = Math.min(this.html.length, open + maxTagLength)
      for (let at = open; at < furthest; at++) {
        const char = this.html[at]
        if (quote) {
          if (char === quote) quote = ''
        } else if ((char === '"' || char === "'") && this.html[at - 1] === '=') {
          quote = char
        } else if (char === '>') {
          return at + 1
        }
      }
      this.quotesAreBalanced = false
    }
    return after(this.html, '>', open)
  }
}

function after(html: string, mark: string, from: number): number {
  const found = html.indexOf(mark, from)
  return found < 0 ? html.length : found + mark.length
}

function readAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>()
  for (const match of tag.matchAll(/(?<![a-z:_-])([a-z:_-]+)=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    attributes.set(match[1].toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4]).trim())
  }
  return attributes
}

function readMeta(tag: string, meta: Map<string, string>): void {
  const attributes = readAttributes(tag)
  const key = (attributes.get('property') ?? attributes.get('name') ?? attributes.get('itemprop'))?.toLowerCase()
  const content = attributes.get('content')
  if (key && content && !meta.has(key)) meta.set(key, content)
}

function readPictureLink(tag: string): string {
  const attributes = readAttributes(tag)
  return attributes.get('rel')?.toLowerCase() === 'image_src' ? (attributes.get('href') ?? '') : ''
}
