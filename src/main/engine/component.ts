import type { ComponentDetails } from '@shared/types'
import { decodeEntities } from './page/html'
import { shorten } from './text'

const maxMarkup = 1_000_000
const maxListed = 60

const removedWithContent = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'title', 'xmp', 'plaintext',
  'noembed', 'noframes', 'math', 'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set', 'head'
])
const removedAlone = new Set(['html', 'body', 'base', 'link', 'meta'])
const withoutClosing = new Set(['br', 'hr', 'img', 'input', 'source', 'wbr', 'col'])
const keptTags = new Set(
  `a abbr address article aside b blockquote br button caption cite code col colgroup dd del details dfn dialog div dl dt em
   fieldset figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label legend li main mark menu meter nav ol
   optgroup option output p picture pre progress q s samp section select small source span strong sub summary sup table tbody td
   textarea tfoot th thead time tr u ul var wbr svg g path rect circle ellipse line polyline polygon text tspan textpath defs use
   symbol clippath mask pattern lineargradient radialgradient stop marker image filter fegaussianblur feoffset feblend fecolormatrix
   fecomposite feflood femerge femergenode fedropshadow`.split(/\s+/)
)
const keptAttributes = new Set(
  `class id style title alt width height role dir lang type placeholder disabled colspan rowspan for start open
   viewbox xmlns preserveaspectratio d x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy points transform fill fill-rule fill-opacity
   stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity opacity
   clip-path clip-rule clippathunits mask maskunits maskcontentunits filter filterunits offset stop-color stop-opacity
   gradientunits gradienttransform patternunits patterncontentunits patterntransform spreadmethod markerwidth markerheight
   markerunits orient refx refy vector-effect color font-family font-size font-weight font-style letter-spacing text-anchor
   dominant-baseline textlength in in2 result stddeviation mode operator k1 k2 k3 k4 values flood-color flood-opacity`.split(/\s+/)
)

export function cleanComponent(details: ComponentDetails): ComponentDetails {
  return {
    name: shorten(textOf(details.name), 200),
    html: cleanMarkup(textOf(details.html)),
    css: cleanCss(textOf(details.css)),
    svg: cleanMarkup(textOf(details.svg)),
    fonts: listOf(details.fonts).map(({ family, weight, sizePx }) => ({
      family: shorten(textOf(family), 100),
      weight: shorten(String(weight ?? ''), 20),
      sizePx: Number.isFinite(sizePx) ? sizePx : 0
    })),
    spacing: listOf(details.spacing).map(({ label, value }) => ({
      label: shorten(textOf(label), 100),
      value: shorten(textOf(value), 100)
    }))
  }
}

const maxOwnWords = 80

export function ownWords(component: ComponentDetails): string {
  const text = decodeEntities(component.html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
  return shorten(text, maxOwnWords)
}

export function cleanMarkup(markup: string): string {
  const html = markup.slice(0, maxMarkup)
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
  const written: string[] = []
  let at = 0
  while (at < html.length) {
    const open = html.indexOf('<', at)
    written.push(escapeText(html.slice(at, open < 0 ? html.length : open)))
    if (open < 0) break
    if (html.startsWith('<!--', open)) {
      at = endAfter(html, '-->', open + 4)
      continue
    }
    if (/[!?]/.test(html[open + 1] ?? '')) {
      at = endAfter(html, '>', open)
      continue
    }
    const isClosing = html[open + 1] === '/'
    const nameAt = open + (isClosing ? 2 : 1)
    const name = /^[a-z][^\s/>]*/.exec(lower.slice(nameAt, nameAt + 80))?.[0]
    if (!name) {
      if (isClosing) at = endAfter(html, '>', open)
      else {
        written.push('&lt;')
        at = open + 1
      }
      continue
    }
    const tag = readTag(html, nameAt + name.length)
    at = tag.end
    if (removedWithContent.has(name)) {
      if (!isClosing && !tag.isSelfClosing) at = endOfElement(html, lower, name, at)
      continue
    }
    if (removedAlone.has(name)) continue
    const isHidden = name === 'input' && tag.attributes.some(([key, value]) => key.toLowerCase() === 'type' && /^\s*hidden\s*$/i.test(value))
    if (isHidden) continue
    const shown = keptTags.has(name) ? html.slice(nameAt, nameAt + name.length) : name === 'form' ? 'div' : 'span'
    if (isClosing) {
      if (!withoutClosing.has(name)) written.push(`</${shown}>`)
      continue
    }
    written.push(`<${shown}${tag.attributes.map((attribute) => cleanAttribute(name, attribute)).join('')}${tag.isSelfClosing ? '/>' : '>'}`)
    if (name === 'textarea') {
      written.push('</textarea>')
      at = tag.isSelfClosing ? at : endOfElement(html, lower, name, at)
    }
  }
  return written.join('')
}

export function cleanCss(css: string): string {
  return css
    .slice(0, maxMarkup)
    .replace(/\/\*[\s\S]*?(\*\/|$)/g, ' ')
    .replace(/<(?=[/!])/g, '\\3c ')
    .replace(/(?<![\w.%/-])@(?!(-webkit-)?(media|supports|keyframes|font-face|container|layer|property)\b)[^;{}]*;?/gi, '')
}

function cleanAttribute(tag: string, [name, raw]: [string, string]): string {
  const key = name.toLowerCase()
  const value = decodeEntities(raw)
  if (key === 'style') return ` style="${escapeAttribute(cleanCss(value))}"`
  if (key === 'src' && (tag === 'img' || tag === 'source')) return isPictureAddress(value) ? ` src="${escapeAttribute(value)}"` : ''
  if (key === 'href' || key === 'xlink:href') {
    const isAllowed = tag === 'image' ? isPictureAddress(value) : tag === 'a' ? /^(https?:\/\/|#)/i.test(value) : value.startsWith('#')
    return isAllowed ? ` ${name}="${escapeAttribute(value)}"` : ''
  }
  return keptAttributes.has(key) || /^aria-[a-z]+$/.test(key) ? ` ${name}="${escapeAttribute(value)}"` : ''
}

function readTag(html: string, from: number): { attributes: [string, string][]; isSelfClosing: boolean; end: number } {
  const attributes: [string, string][] = []
  const attribute = /[\s/]*([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)))?/y
  attribute.lastIndex = from
  let end = from
  for (let match = attribute.exec(html); match; match = attribute.exec(html)) {
    end = attribute.lastIndex
    attributes.push([match[1], match[2] ?? match[3] ?? match[4] ?? ''])
  }
  const close = html.indexOf('>', end)
  return close < 0
    ? { attributes: [], isSelfClosing: false, end: html.length }
    : { attributes, isSelfClosing: html[close - 1] === '/', end: close + 1 }
}

function endOfElement(html: string, lower: string, name: string, from: number): number {
  const close = lower.indexOf(`</${name}`, from)
  return close < 0 ? html.length : endAfter(html, '>', close)
}

function endAfter(html: string, mark: string, from: number): number {
  const found = html.indexOf(mark, from)
  return found < 0 ? html.length : found + mark.length
}

function isPictureAddress(value: string): boolean {
  return /^(https?:\/\/|data:image\/(png|jpeg|gif|webp|avif);)/i.test(value)
}

function escapeText(text: string): string {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttribute(value: string): string {
  return escapeText(value.replace(/&/g, '&amp;')).replace(/"/g, '&quot;')
}

function listOf<T>(list: readonly T[]): T[] {
  return Array.isArray(list) ? list.slice(0, maxListed) : []
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
