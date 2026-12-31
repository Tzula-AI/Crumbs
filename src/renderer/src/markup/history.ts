import type { Mark } from '@shared/marks'

export interface History {
  marks: Mark[]
  past: Mark[][]
  future: Mark[][]
  joins: string
}

export const startHistory = (marks: Mark[]): History => ({ marks, past: [], future: [], joins: '' })

export const isSame = (one: readonly Mark[], other: readonly Mark[]) => one === other || JSON.stringify(one) === JSON.stringify(other)

export const worthKeeping = (marks: readonly Mark[]) => marks.filter((mark) => mark.kind !== 'text' || mark.text.trim())

export function change(history: History, marks: Mark[], joins = ''): History {
  const isJoined = joins !== '' && joins === history.joins
  const past = isJoined ? history.past : [...history.past, history.marks]
  const before = past[past.length - 1]
  if (isSame(before, marks)) return { marks: before, past: past.slice(0, -1), future: isJoined ? [] : history.future, joins: '' }
  return { marks, past, future: [], joins }
}

export function undo({ marks, past, future }: History): History {
  const before = past[past.length - 1]
  return before ? { marks: before, past: past.slice(0, -1), future: [marks, ...future], joins: '' } : { marks, past, future, joins: '' }
}

export function redo({ marks, past, future }: History): History {
  const [next, ...rest] = future
  return next ? { marks: next, past: [...past, marks], future: rest, joins: '' } : { marks, past, future, joins: '' }
}
