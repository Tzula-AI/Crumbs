import type { Board, ChatQuestion, Style } from '@shared/types'

interface Example { text: string; about?: ChatQuestion['about'] }

export function exampleQuestions(own: { tags: string[]; styles: Pick<Style, 'id' | 'name'>[]; boards: Pick<Board, 'id' | 'name' | 'count'>[] }): Example[] {
  const examples: Example[] = [{ text: 'What do I keep saving?' }]
  const style = own.styles[0], board = own.boards.find(entry => entry.count > 0), [first, second] = own.tags
  if (style) examples.push({ text: `What makes ${style.name} work?`, about: { kind: 'style', id: style.id } })
  if (board) examples.push({ text: `What is missing from ${board.name}?`, about: { kind: 'board', id: board.id } })
  if (first && second) examples.push({ text: `What do my ${first} and ${second} saves have in common?` })
  else if (first) examples.push({ text: `Which of my ${first} saves are the boldest?` })
  return examples.slice(0, 4)
}
