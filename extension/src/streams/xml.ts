export interface XmlNode {
  name: string
  attributes: Record<string, string>
  children: XmlNode[]
  text: string
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (text: string) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex: string, decimal: string, name: string) =>
  (hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : decimal ? String.fromCodePoint(Number(decimal)) : ENTITIES[name] ?? whole))

export function readXml(source: string): XmlNode {
  const top: XmlNode = { name: '', attributes: {}, children: [], text: '' }
  const open = [top]
  const clean = source.replace(/<!--[^]*?-->|<\?[^]*?\?>|<!DOCTYPE[^>]*>/g, '').replace(/<!\[CDATA\[([^]*?)\]\]>/g, (_, text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
  for (const [, closing, name, attributes, single, text] of clean.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>([^<]*)/g)) {
    if (closing) {
      if (open.length > 1) open.pop()
      continue
    }
    const node: XmlNode = { name: name.split(':').at(-1)!, attributes: {}, children: [], text: plain(text.trim()) }
    for (const [, key, , double, one] of attributes.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) node.attributes[key] = plain(double ?? one ?? '')
    open.at(-1)!.children.push(node)
    if (!single) open.push(node)
  }
  return top
}

export const childrenOf = (node: XmlNode | undefined, name: string) => node?.children.filter((child) => child.name === name) ?? []
export const childOf = (node: XmlNode | undefined, name: string) => node?.children.find((child) => child.name === name)
