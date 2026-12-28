import { describe, expect, it } from 'vitest'
import type { ChatDetail, ChatMessage } from '@shared/types'
import { parseRoute, formatRoute } from '@/app/route'
import { exampleQuestions } from '@/chat/examples'
import { plainText, readBlocks } from '@/chat/markdown'
import { exchangesOf, isBusy, withMessage } from '@/chat/store'
import { dayText } from '@/ui/format'

const message = (id: string, from: ChatMessage['from'], state: ChatMessage['state'] = 'done', text = ''): ChatMessage =>
  ({ id, from, text, items: [], attachedItems: [], changes: [], about: null, state, error: '', createdAt: 0 })
const chat = (messages: ChatMessage[]): ChatDetail => ({ id: 'c', title: 'Chat', updatedAt: 0, messages })

describe('answer text', () => {
  it('reads paragraphs, bold and both kinds of list', () => {
    expect(readBlocks('Three things.\n\n1. **Soft** keys\n2. Loud type\n\n- one\n- two\n\nThe end.')).toEqual([
      { kind: 'paragraph', spans: [{ text: 'Three things.', bold: false }] },
      { kind: 'numbers', rows: [[{ text: 'Soft', bold: true }, { text: ' keys', bold: false }], [{ text: 'Loud type', bold: false }]] },
      { kind: 'bullets', rows: [[{ text: 'one', bold: false }], [{ text: 'two', bold: false }]] },
      { kind: 'paragraph', spans: [{ text: 'The end.', bold: false }] }
    ])
  })

  it('keeps markup it does not know as plain text', () => {
    const blocks = readBlocks('<img src=x onerror=alert(1)> # Heading [link](https://example.com)')
    expect(blocks).toEqual([{ kind: 'paragraph', spans: [{ text: '<img src=x onerror=alert(1)> # Heading [link](https://example.com)', bold: false }] }])
  })

  it('joins wrapped lines of one paragraph and shows a half written bold as bold', () => {
    expect(readBlocks('The rust\nsofa and **the terra')).toEqual([{ kind: 'paragraph', spans: [{ text: 'The rust', bold: false }, { text: ' sofa and ', bold: false }, { text: 'the terra', bold: true }] }])
  })

  it('copies an answer without the marks', () => {
    expect(plainText('These **five**.\n\n1. One\n2. Two\n\n- a')).toBe('These five.\n\n1. One\n2. Two\n\n- a')
  })
})

describe('a chat as it arrives', () => {
  it('replaces a reply by id while it grows and adds one it has not seen', () => {
    const start = chat([message('q', 'person'), message('a', 'crumbs', 'searching')])
    const grown = withMessage(start, message('a', 'crumbs', 'writing', 'Three'))
    expect(grown.messages.map(entry => entry.text)).toEqual(['', 'Three'])
    expect(withMessage(grown, message('b', 'crumbs')).messages).toHaveLength(3)
    expect(start.messages[1].text).toBe('')
  })

  it('is busy only while the last reply is searching or writing', () => {
    expect(isBusy(chat([message('q', 'person'), message('a', 'crumbs', 'writing')]))).toBe(true)
    expect(isBusy(chat([message('q', 'person'), message('a', 'crumbs', 'stopped')]))).toBe(false)
    expect(isBusy(chat([message('q', 'person')]))).toBe(false)
    expect(isBusy(null)).toBe(false)
  })

  it('pairs each question with its reply', () => {
    const pairs = exchangesOf([message('q1', 'person'), message('a1', 'crumbs'), message('q2', 'person')])
    expect(pairs.map(pair => [pair.question.id, pair.reply?.id ?? null])).toEqual([['q1', 'a1'], ['q2', null]])
  })
})

describe('questions to try', () => {
  it('are built from the person\'s own styles, boards and tags', () => {
    const examples = exampleQuestions({ tags: ['ui', 'office'], styles: [{ id: 's', name: 'Brutalism' }], boards: [{ id: 'empty', name: 'Empty', count: 0 }, { id: 'b', name: 'Office refresh', count: 4 }] })
    expect(examples).toEqual([
      { text: 'What do I keep saving?' },
      { text: 'What makes Brutalism work?', about: { kind: 'style', id: 's' } },
      { text: 'What is missing from Office refresh?', about: { kind: 'board', id: 'b' } },
      { text: 'What do my ui and office saves have in common?' }
    ])
  })

  it('still offer one when the library has no styles, boards or tags', () => {
    expect(exampleQuestions({ tags: [], styles: [], boards: [] })).toEqual([{ text: 'What do I keep saving?' }])
  })
})

describe('chat addresses and days', () => {
  it('round trips a chat address', () => {
    const route = parseRoute('#/chat/c%2F1')
    expect([route.view, route.chatId]).toEqual(['chat', 'c/1'])
    expect(formatRoute(route)).toBe('#/chat/c%2F1')
    expect(parseRoute('#/chat').chatId).toBe('')
  })

  it('names today and yesterday and dates the rest', () => {
    const now = new Date(2026, 11, 28, 9).getTime()
    expect(dayText(new Date(2026, 11, 28, 0, 5).getTime(), now)).toBe('Today')
    expect(dayText(new Date(2026, 11, 27, 23, 55).getTime(), now)).toBe('Yesterday')
    expect(dayText(new Date(2026, 11, 20).getTime(), now)).toMatch(/20/)
    expect(dayText(new Date(2025, 11, 20).getTime(), now)).toMatch(/2025/)
  })
})
