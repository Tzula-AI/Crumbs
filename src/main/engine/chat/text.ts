const mark = /(\*\*\s*)?\[\[([^[\]\n]*\bitem-\d+[^[\]\n]*)\]\](\s*\*\*)?/g
const namesInBrackets = /\s*[[(]\s*item-\d+(?:\s*(?:,|;|&|and)?\s*item-\d+)*\s*[\])]/g
const bareName = /\bitem-(\d+)\b/g
const unfinishedMark = /\s*(?:\*\*\s*)?(?:\[\[[^\]\n]*\]\][*\s]*\p{L}*|\[\[[^\]\n]*\]?|[[(]+\s*[^\])\n]{0,80}|\b(?:i|it|ite|item|item-|item-\d+))$/u
const needsName = /(?:^|[\s(])(?:is|are|was|in|of|with|to|like|than|and|or|from|as|both|at|on|by|for)\s*$/i
const startsSentence = /(?:^|[.!?:]\s|\n)\s*(?:-\s+|\d+\.\s+)?$/
const article = /^\s*(?:the|a|an|your|this|that|these|those)\b/i
const thinking = /<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi

export function numbersMentioned(written: string): number[] {
  const numbers = written.replace(thinking, '').matchAll(/\bitem-(\d+)\b/g)
  return [...new Set(Array.from(numbers, ([, number]) => Number(number)))]
}

export type TitleOf = (number: number) => string

export function readableText(written: string, isStillWriting: boolean, titleOf: TitleOf = () => ''): string {
  let text = written.replace(thinking, '')
  if (isStillWriting) text = text.replace(/(?<!\*)\*$/, '').replace(unfinishedMark, '')
  text = named(text, titleOf)
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/<\/?(?!https?:)[a-z][^>\n]*>/gi, '')
    .replace(/<?\bhttps?:\/\/(?:www\.)?([^\s/)>\]]+)[^\s)>\]]*>?/g, '$1')
    .replace(/`+(?:[a-z]+\n)?/g, '')
    .split('\n')
    .flatMap(plainLine)
    .join('\n')
    .replace(/\s*\(\s*[,;]?\s*\)/g, '')
    .replace(/[^\S\n]+([,.;:!?])/g, '$1')
    .replace(/(\S)[^\S\n]{2,}/g, '$1 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const isBoldOpen = (text.match(/\*\*/g)?.length ?? 0) % 2 === 1
  if (!isBoldOpen) return text
  const at = text.lastIndexOf('**')
  return (text.slice(0, at) + text.slice(at + 2)).trimEnd()
}

function named(written: string, titleOf: TitleOf): string {
  const names = (numbers: string) =>
    numbersMentioned(numbers)
      .map((number) => titleOf(number).replace(/[*<>[\]|`\n]+/g, ' ').trim() || 'this item')
      .join(', ')
  return written
    .replace(mark, (whole: string, open = '', numbers: string, close = '', at: number) => {
      if (open && close) return `**${names(numbers)}**`
      const before = written.slice(0, at)
      const after = written.slice(at + whole.length)
      const isFollowedByArticle = article.test(after)
      const opensSentence = startsSentence.test(before) && /^(?:\s+\p{Ll}|\s*[:,–—])/u.test(after)
      const isTheName = !isFollowedByArticle && (opensSentence || needsName.test(before))
      return isTheName ? `${open}${names(numbers)}${close}` : opensSentence ? `${open}\0` : `${open}${close}`
    })
    .replace(/\0\s*(\p{Ll})/gu, (_, letter: string) => letter.toUpperCase())
    .replace(namesInBrackets, '')
    .replace(bareName, (name) => names(name))
}

function plainLine(line: string): string[] {
  if (/^\s*(?:[-*_]\s*){3,}$/.test(line) || /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line)) return []
  const cells = /^\s*\|(.+?)\|?\s*$/.exec(line)?.[1]
  const plain = cells ? cells.split('|').map((cell) => cell.trim()).filter(Boolean).join(', ') : line
  return [
    plain
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^(\s*)[*•–]\s+/, '$1- ')
      .replace(/(^|[\s(])\*(?!\s|\*)([^*\n]+)\*(?!\*)/g, '$1$2')
      .trimEnd()
  ]
}
