import type { ComponentDetails } from '@shared/types'
import { hasOwnText, isElement, styleOf } from './parts'
import { writtenSizes } from './written'

const MOST_ELEMENTS = 1500
const MOST_FONTS = 12
const INHERITED = [
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'text-transform',
  'text-indent', 'text-shadow', 'white-space', 'list-style-type', 'list-style-position', 'visibility', 'font-variant-numeric', 'font-feature-settings', 'font-variation-settings'
]
const INITIAL: Record<string, string> = {
  display: 'inline', position: 'static', 'box-sizing': 'content-box', 'background-image': 'none', 'background-size': 'auto', 'background-position': '0% 0%',
  'background-repeat': 'repeat', 'background-clip': 'border-box', '-webkit-text-fill-color': '', opacity: '1', 'box-shadow': 'none', 'row-gap': 'normal', 'column-gap': 'normal',
  'flex-direction': 'row', 'flex-wrap': 'nowrap', 'align-items': 'normal', 'align-content': 'normal', 'justify-content': 'normal', 'justify-items': 'normal', 'align-self': 'auto', 'justify-self': 'auto',
  'flex-grow': '0', 'flex-shrink': '1', order: '0', 'overflow-x': 'visible', 'overflow-y': 'visible', transform: 'none', rotate: 'none', scale: 'none', translate: 'none', filter: 'none', 'backdrop-filter': 'none',
  'object-fit': 'fill', 'object-position': '50% 50%', 'aspect-ratio': 'auto', 'mix-blend-mode': 'normal', 'text-decoration-line': 'none', 'text-overflow': 'clip', 'vertical-align': 'baseline',
  'z-index': 'auto', 'clip-path': 'none', 'mask-image': 'none', '-webkit-line-clamp': 'none', '-webkit-box-orient': 'horizontal', 'grid-auto-flow': 'row', 'grid-column-start': 'auto', 'grid-column-end': 'auto',
  'grid-row-start': 'auto', 'grid-row-end': 'auto', 'border-collapse': 'separate', float: 'none', isolation: 'auto'
}
const AS_WRITTEN: Record<string, string> = {
  width: 'auto', height: 'auto', 'min-width': 'auto', 'min-height': 'auto', 'max-width': 'none', 'max-height': 'none', 'flex-basis': 'auto',
  'grid-template-columns': 'none', 'grid-template-rows': 'none', top: 'auto', right: 'auto', bottom: 'auto', left: 'auto'
}
const SIDES = ['top', 'right', 'bottom', 'left'] as const
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const
const WEIGHTS: Record<string, string> = { 100: 'Thin', 200: 'Extralight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extrabold', 900: 'Black' }

const TAGS = new Set(`a abbr address article aside b blockquote br button caption cite code col colgroup dd del details dfn dialog div dl dt em fieldset figcaption figure footer
  h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label legend li main mark menu meter nav ol optgroup option output p picture pre progress q s samp section select small span strong
  sub summary sup table tbody td textarea tfoot th thead time tr u ul var wbr`.split(/\s+/))
const DROPPED = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'frame', 'object', 'embed', 'link', 'meta', 'base', 'title', 'head', 'source', 'track', 'param', 'math'])
const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'wbr', 'col'])
const KEPT_ATTRIBUTES = ['alt', 'title', 'role', 'aria-label', 'aria-hidden', 'placeholder', 'type', 'colspan', 'rowspan', 'lang', 'dir', 'disabled', 'start', 'open']
const SVG_TAGS = new Set(`svg g path rect circle ellipse line polyline polygon text tspan textPath defs symbol clipPath mask pattern linearGradient radialGradient stop marker
  image filter feGaussianBlur feOffset feBlend feColorMatrix feComposite feFlood feMerge feMergeNode feDropShadow`.split(/\s+/))
const SVG_ATTRIBUTES = new Set(`id viewBox xmlns preserveAspectRatio d x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy points transform fill-rule fill-opacity stroke-linecap stroke-linejoin
  stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits filter filterUnits offset gradientUnits
  gradientTransform patternUnits patternContentUnits patternTransform spreadMethod markerWidth markerHeight markerUnits orient refX refY vector-effect text-anchor dominant-baseline
  in in2 result stdDeviation mode operator k1 k2 k3 k4 values flood-color flood-opacity width height`.split(/\s+/))

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function plainColors(value: string): string {
  return value.replace(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g, (whole, red: string, green: string, blue: string, alpha?: string) =>
    alpha === undefined || alpha === '1' ? `#${[red, green, blue].map((part) => Number(part).toString(16).padStart(2, '0')).join('')}` : whole)
}

function boxValue(values: string[]): string {
  const [top, right, bottom, left] = values
  if (right !== left) return values.join(' ')
  if (top !== bottom) return `${top} ${right} ${bottom}`
  return top === right ? top : `${top} ${right}`
}

const isClear = (color: string) => color === 'transparent' || /^(rgba\(.*,\s*0\)|.*\/\s*0\))$/.test(color)
const roundedPx = (value: string) => value.replace(/\d+\.\d{3,}(?=px)/g, (length) => String(Math.round(Number(length) * 100) / 100))

function declarationsOf(element: Element, parentStyle: CSSStyleDeclaration | null, pseudo?: '::before' | '::after'): string[] {
  const style = styleOf(element, pseudo)
  const get = (name: string) => style.getPropertyValue(name)
  const isRoot = !parentStyle
  const written = pseudo ? null : writtenSizes(element, style)
  const lines: string[] = []
  const add = (name: string, value: string) => lines.push(`${name}: ${roundedPx(plainColors(value))}`)

  if (pseudo) add('content', get('content'))
  const color = get('background-color')
  if (!isClear(color)) add(get('background-image') === 'none' ? 'background' : 'background-color', color)
  const differs = (name: string) => !parentStyle || parentStyle.getPropertyValue(name) !== get(name)
  if (isRoot) {
    add('color', get('color'))
    const slant = get('font-style') === 'normal' ? '' : `${get('font-style')} `
    add('font', `${slant}${get('font-weight')} ${get('font-size')}/${get('line-height')} ${get('font-family')}`)
  }
  const inFont = /^(color|font-(family|size|weight|style)|line-height)$/
  for (const name of INHERITED) {
    if (isRoot ? inFont.test(name) : !differs(name)) continue
    const value = get(name)
    if (isRoot && /^(normal|none|start|auto|0px|disc|outside|visible)$/.test(value)) continue
    add(name, value)
  }

  const radii = CORNERS.map((corner) => get(`border-${corner}-radius`))
  if (radii.some((radius) => radius !== '0px')) add('border-radius', radii.some((radius) => radius.includes(' ')) ? get('border-radius') : boxValue(radii))
  const borders = SIDES.map((side) => {
    const width = get(`border-${side}-width`)
    const kind = get(`border-${side}-style`)
    return kind === 'none' || width === '0px' ? '' : `${width} ${kind} ${get(`border-${side}-color`)}`
  })
  if (borders.every((border) => border === borders[0])) {
    if (borders[0]) add('border', borders[0])
  } else SIDES.forEach((side, index) => borders[index] && add(`border-${side}`, borders[index]))

  const padding = SIDES.map((side) => get(`padding-${side}`))
  if (padding.some((value) => value !== '0px')) add('padding', boxValue(padding))
  if (!isRoot) {
    const margin = SIDES.map((side) => (written?.(`margin-${side}`) === 'auto' ? 'auto' : get(`margin-${side}`)))
    if (margin.some((value) => value !== '0px')) add('margin', boxValue(margin))
  }

  const isPositioned = get('position') !== 'static'
  for (const [name, initial] of Object.entries(INITIAL)) {
    const value = get(name)
    if (value === initial) continue
    if (name === 'row-gap' || name === 'column-gap') continue
    if (name === '-webkit-text-fill-color' && value === get('color')) continue
    if (name === 'position' && isRoot) add(name, 'relative')
    else if (isRoot && /^(z-index|float|order|flex-grow|flex-shrink|align-self|justify-self|grid-(column|row)-.*|visibility)$/.test(name)) continue
    else if (name.startsWith('overflow-')) continue
    else add(name, value)
  }
  const gaps = [get('row-gap'), get('column-gap')]
  if (gaps.some((gap) => gap !== 'normal')) add('gap', gaps[0] === gaps[1] ? gaps[0] : gaps.join(' '))
  const flows = [get('overflow-x'), get('overflow-y')]
  if (flows.some((flow) => flow !== 'visible')) add('overflow', flows[0] === flows[1] ? flows[0] : flows.join(' '))

  if (isRoot) {
    add('width', `${element.getBoundingClientRect().width}px`)
    if (get('box-sizing') === 'content-box') lines.push('box-sizing: border-box')
    return lines
  }
  for (const [name, initial] of Object.entries(AS_WRITTEN)) {
    if (/^(top|right|bottom|left)$/.test(name) && !isPositioned) continue
    const value = written ? written(name) ?? initial : get(name)
    if (value !== initial && !(name.startsWith('min-') && value === '0px')) add(name, value)
  }
  if (element.localName === 'img' || element.localName === 'video' || element.localName === 'canvas') {
    if (!lines.some((line) => line.startsWith('width:'))) add('width', get('width'))
    if (!lines.some((line) => line.startsWith('height:'))) add('height', get('height'))
  }
  return lines
}

export function svgSource(element: Element): string {
  const { width, height } = element.getBoundingClientRect()
  const root = element.getRootNode() as Document | ShadowRoot
  const wanted = new Set<string>()
  const present = new Set([...element.querySelectorAll('[id]')].map(({ id }) => id))
  const opening = new Set<Element>()

  const write = (node: Element, isRoot: boolean): string => {
    if (node.localName === 'use') {
      const address = node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? ''
      const target = address.startsWith('#') ? root.getElementById(address.slice(1)) ?? node.ownerDocument.getElementById(address.slice(1)) : null
      if (!target || opening.has(target)) return ''
      opening.add(target)
      const inner = target.localName === 'symbol' || target.localName === 'svg' ? [...target.children].map((child) => write(child, false)).join('') : write(target, false)
      opening.delete(target)
      const viewBox = target.getAttribute('viewBox')
      const place = ['x', 'y', 'width', 'height'].flatMap((name) => (node.hasAttribute(name) ? [` ${name}="${escaped(node.getAttribute(name)!)}"`] : [])).join('')
      return viewBox ? `<svg viewBox="${escaped(viewBox)}"${place}>${inner}</svg>` : `<g transform="translate(${Number(node.getAttribute('x')) || 0} ${Number(node.getAttribute('y')) || 0})">${inner}</g>`
    }
    if (!SVG_TAGS.has(node.localName)) return ''
    const attributes: Record<string, string> = {}
    for (const { name, value } of node.attributes) if (SVG_ATTRIBUTES.has(name)) attributes[name] = value
    if (node.localName === 'image') {
      const address = node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? ''
      if (address) attributes['href'] = new URL(address, node.baseURI).href
    }
    const isConnected = node.isConnected && !node.closest('symbol, defs')
    const style = styleOf(node)
    for (const name of ['fill', 'stroke', 'stroke-width', 'opacity', 'stop-color', 'stop-opacity']) {
      const attribute = node.getAttribute(name)
      const usual = { fill: 'rgb(0, 0, 0)', stroke: 'none', 'stroke-width': '1px', opacity: '1', 'stop-color': 'rgb(0, 0, 0)', 'stop-opacity': '1' }[name]!
      const value = isConnected || attribute !== 'currentColor' ? style.getPropertyValue(name) : styleOf(element).color
      if (value && (value !== usual || attribute)) attributes[name] = plainColors(value)
    }
    if (isRoot) Object.assign(attributes, { xmlns: 'http://www.w3.org/2000/svg', width: String(Math.round(width * 100) / 100), height: String(Math.round(height * 100) / 100) })
    for (const value of Object.values(attributes)) for (const [, id] of value.matchAll(/url\(["']?#([^"')]+)/g)) if (!present.has(id)) wanted.add(id)
    const inner = [...node.childNodes].map((child) => (isElement(child) ? write(child, false) : node.localName.startsWith('t') && child.nodeType === 3 ? escaped(child.nodeValue ?? '') : '')).join('')
    return `<${node.localName}${Object.entries(attributes).map(([name, value]) => ` ${name}="${escaped(value.replace(/url\(["']([^"')]+)["']\)/g, 'url($1)'))}"`).join('')}>${inner}</${node.localName}>`
  }

  const source = write(element, true)
  const outside = [...wanted].map((id) => root.getElementById(id)).filter((found) => found !== null).map((found) => write(found, false)).join('')
  return outside ? source.replace(/<\/svg>$/, `<defs>${outside}</defs></svg>`) : source
}

export function describeComponent(element: Element, partName: string, siteName: string): ComponentDetails {
  const base = partName.toLowerCase()
  const classes = new Map<string, string>()
  const rules: string[] = []
  let count = 0
  const classFor = (body: string[], extra: [string, string[]][]): string => {
    const key = JSON.stringify([body, extra])
    const known = classes.get(key)
    if (known) return known
    const name = classes.size ? `${base}-${classes.size}` : base
    classes.set(key, name)
    const rule = (selector: string, lines: string[]) => rules.push(`${selector} {\n${lines.map((line) => `  ${line};`).join('\n')}\n}`)
    rule(`.${name}`, body)
    for (const [pseudo, lines] of extra) rule(`.${name}${pseudo}`, lines)
    return name
  }

  const write = (node: Element, parentStyle: CSSStyleDeclaration | null): string => {
    if (++count > MOST_ELEMENTS || DROPPED.has(node.localName)) return ''
    const style = styleOf(node)
    if (style.display === 'none') return ''
    const { localName } = node
    if (localName === 'input' && (node as HTMLInputElement).type === 'hidden') return ''
    const name = classFor(declarationsOf(node, parentStyle), (['::before', '::after'] as const).flatMap((pseudo) => {
      const { content, display } = styleOf(node, pseudo)
      return content === 'none' || content === 'normal' || display === 'none' ? [] : [[pseudo, declarationsOf(node, style, pseudo)]] as [string, string[]][]
    }))
    if (localName === 'svg') return svgSource(node).replace('<svg', `<svg class="${name}"`)
    const tag = TAGS.has(localName) ? localName : localName === 'video' || localName === 'canvas' ? 'div' : localName.includes('-') || localName === 'form' ? 'div' : 'span'
    const attributes = [`class="${name}"`]
    for (const kept of KEPT_ATTRIBUTES) if (node.hasAttribute(kept)) attributes.push(`${kept}="${escaped(node.getAttribute(kept)!.slice(0, 1000))}"`)
    if (localName === 'a' && /^https?:$/.test((node as HTMLAnchorElement).protocol)) attributes.push(`href="${escaped((node as HTMLAnchorElement).href)}"`)
    if (localName === 'img') {
      const { currentSrc, src } = node as HTMLImageElement
      if (/^(https?:|data:image\/)/.test(currentSrc || src)) attributes.push(`src="${escaped(currentSrc || src)}"`)
    }
    const opened = `<${tag} ${attributes.join(' ')}>`
    if (VOID_TAGS.has(tag)) return opened
    if (localName === 'textarea' || localName === 'video' || localName === 'canvas') return `${opened}</${tag}>`
    return `${opened}${childrenOf(node).map((child) => (isElement(child) ? write(child, style) : child.nodeType === 3 ? escaped(child.nodeValue ?? '') : '')).join('')}</${tag}>`
  }

  const isIcon = element.localName === 'svg'
  const html = write(element, null)
  rules.push(`:where(.${base}, .${base} :not(svg, svg *)) {\n  all: unset;\n}`)
  return {
    name: siteName ? `${partName} from ${siteName}` : partName,
    html: html.trim(), css: isIcon ? `color: ${plainColors(styleOf(element).color)};` : rules.join('\n\n'),
    fonts: fontsIn(element), spacing: spacingOf(element), svg: isIcon ? svgSource(element) : ''
  }
}

function childrenOf(node: Element): Node[] {
  if (node.localName === 'slot') {
    const given = (node as HTMLSlotElement).assignedNodes()
    if (given.length) return given
  }
  return [...(node.shadowRoot ?? node).childNodes]
}

export function eachElement(root: Element, visit: (element: Element) => void): void {
  let count = 0
  const walk = (node: Element) => {
    if (++count > MOST_ELEMENTS) return
    visit(node)
    for (const child of childrenOf(node)) if (isElement(child)) walk(child)
  }
  walk(root)
}

function fontsIn(root: Element): ComponentDetails['fonts'] {
  const used = new Map<string, { font: ComponentDetails['fonts'][number]; letters: number }>()
  eachElement(root, (element) => {
    if (!hasOwnText(element)) return
    const { fontFamily, fontWeight, fontSize } = styleOf(element)
    const family = fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '')
    const font = { family, weight: WEIGHTS[fontWeight] ?? fontWeight, sizePx: Math.round(parseFloat(fontSize) * 100) / 100 }
    const key = JSON.stringify(font)
    const letters = [...element.childNodes].reduce((sum, node) => sum + (node.nodeType === 3 ? node.nodeValue!.trim().length : 0), 0)
    const known = used.get(key)
    if (known) known.letters += letters
    else used.set(key, { font, letters })
  })
  return [...used.values()].sort((one, other) => other.font.sizePx - one.font.sizePx || other.letters - one.letters).slice(0, MOST_FONTS).map(({ font }) => font)
}

function spacingOf(element: Element): ComponentDetails['spacing'] {
  const style = styleOf(element)
  const padding = boxValue(SIDES.map((side) => style.getPropertyValue(`padding-${side}`)))
  const gaps = [style.rowGap, style.columnGap]
  const gap = gaps[0] === gaps[1] ? gaps[0] : gaps.join(' ')
  const radius = boxValue(CORNERS.map((corner) => style.getPropertyValue(`border-${corner}-radius`)))
  return [{ label: 'Padding', value: padding }, { label: 'Gap', value: gap }, { label: 'Radius', value: radius }]
    .filter(({ value }) => value !== '0px' && !value.includes('normal'))
}
