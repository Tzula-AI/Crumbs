const SVG = 'http://www.w3.org/2000/svg'

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, attributes?: Record<string, string>, ...children: (Node | string)[]): HTMLElementTagNameMap[K]
export function make(tag: string, attributes?: Record<string, string>, ...children: (Node | string)[]): HTMLElement
export function make(tag: string, attributes: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElement {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  element.append(...children)
  return element
}

const outlines = {
  tick: ['M5 12.5 10 17.5 19.5 7'],
  down: ['M6 9.5 12 15.5 18 9.5'],
  plus: ['M12 5v14', 'M5 12h14'],
  board: ['M4 6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M13 6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2z', 'M4 19a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 11 19a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 4 19z', 'M13 15a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2z'],
  page: ['M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M4 9h16'],
  record: ['M3 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M15 10.5l6-3v9l-6-3z'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z']
}

function shape(name: string, attributes: Record<string, string>): SVGElement {
  const element = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
  return element
}

export type IconName = keyof typeof outlines | 'crumbs'

export function icon(name: IconName, size: number): SVGElement {
  const isMark = name === 'crumbs'
  const svg = shape('svg', {
    width: String(size), height: String(size), viewBox: isMark ? '0 0 64 64' : '0 0 24 24', 'aria-hidden': 'true',
    ...(isMark ? { fill: 'currentColor' } : { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  })
  if (isMark) {
    svg.append(
      shape('rect', { x: '7', y: '7', width: '23', height: '30', rx: '5.5' }), shape('rect', { x: '34', y: '7', width: '23', height: '19', rx: '5.5' }),
      shape('rect', { x: '7', y: '41', width: '23', height: '16', rx: '5.5' }), shape('circle', { cx: '45.5', cy: '43.5', r: '10' }))
  } else svg.append(...outlines[name].map((d) => shape('path', { d })))
  return svg
}
