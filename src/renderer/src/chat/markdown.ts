export interface Span { text: string; bold: boolean }
type Block = { kind: 'paragraph'; spans: Span[] } | { kind: 'bullets' | 'numbers'; rows: Span[][] }

function readSpans(line: string): Span[] {
  const spans: Span[] = []
  line.split('**').forEach((text, index) => { if (text) spans.push({ text, bold: index % 2 === 1 }) })
  return spans
}

const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBER = /^\s*\d+[.)]\s+(.*)$/

export function readBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let open = null as Block | null
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd()
    const bullet = BULLET.exec(line), number = bullet ? null : NUMBER.exec(line)
    const kind = bullet ? 'bullets' : number ? 'numbers' : 'paragraph'
    if (!line.trim()) { open = null; continue }
    if (kind !== 'paragraph') {
      const spans = readSpans((bullet ?? number)![1])
      if (open?.kind === kind) open.rows.push(spans)
      else blocks.push(open = { kind, rows: [spans] })
    } else if (open?.kind === 'paragraph') {
      open.spans.push(...readSpans(` ${line.trim()}`))
    } else {
      blocks.push(open = { kind, spans: readSpans(line.trim()) })
    }
  }
  return blocks
}

export function plainText(text: string): string {
  return readBlocks(text).map(block => block.kind === 'paragraph'
    ? block.spans.map(span => span.text).join('')
    : block.rows.map((row, index) => `${block.kind === 'numbers' ? `${index + 1}.` : '-'} ${row.map(span => span.text).join('')}`).join('\n')).join('\n\n')
}
