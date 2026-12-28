import { useEffect, useSyncExternalStore } from 'react'
import type { Chat, ChatDetail, ChatMessage, ChatQuestion, ChatSubject, Item } from '@shared/types'

const details = new Map<string, ChatDetail>()
const missing = new Set<string>()
let list: Chat[] | null = null
let listening = false
const listeners = new Set<() => void>()
const publish = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function withMessage(chat: ChatDetail, message: ChatMessage): ChatDetail {
  const at = chat.messages.findIndex(entry => entry.id === message.id)
  return { ...chat, messages: at < 0 ? [...chat.messages, message] : chat.messages.map((entry, index) => index === at ? message : entry) }
}

export function isBusy(chat: ChatDetail | null): boolean {
  const last = chat?.messages.at(-1)
  return last?.from === 'crumbs' && (last.state === 'searching' || last.state === 'writing')
}

interface Exchange { question: ChatMessage; reply: ChatMessage | null }

export function exchangesOf(messages: ChatMessage[]): Exchange[] {
  const exchanges: Exchange[] = []
  for (const message of messages) {
    if (message.from === 'person') exchanges.push({ question: message, reply: null })
    else if (exchanges.length) exchanges[exchanges.length - 1].reply = message
  }
  return exchanges
}

async function refreshList() {
  list = await window.crumbs.chats()
  publish()
}

function listen() {
  if (listening) return
  listening = true
  window.crumbs.onChatMessage(({ chatId, message }) => {
    const chat = details.get(chatId)
    if (!chat) return
    details.set(chatId, withMessage(chat, message))
    publish()
    if (message.state === 'done') void refreshList()
  })
  window.crumbs.onLibraryChange(() => {
    void refreshList()
    for (const [id, held] of details) {
      if (!isBusy(held)) void window.crumbs.chat(id).then(fresh => { if (fresh && !isBusy(details.get(id) ?? null)) { details.set(id, fresh); publish() } })
    }
  })
}

function keep(chat: ChatDetail) {
  details.set(chat.id, chat)
  publish()
  void refreshList()
  return chat
}

export const chats = {
  send: (question: ChatQuestion) => window.crumbs.sendToChat(question).then(keep),
  retry: (chatId: string) => window.crumbs.retryChat(chatId).then(keep),
  undo: (chatId: string, changeId: string) => window.crumbs.undoChatChange(chatId, changeId).then(keep),
  stop: (chatId: string) => window.crumbs.stopChat(chatId),
  async rename(id: string, title: string) {
    await window.crumbs.renameChat(id, title)
    const chat = details.get(id)
    if (chat) details.set(id, { ...chat, title })
    await refreshList()
  },
  async remove(id: string) {
    await window.crumbs.deleteChat(id)
    details.delete(id)
    await refreshList()
  }
}

export function useChats(): Chat[] | null {
  useEffect(() => { listen(); void refreshList() }, [])
  return useSyncExternalStore(subscribe, () => list)
}

export function useChat(id: string): { chat: ChatDetail | null; isMissing: boolean } {
  useEffect(() => {
    listen()
    if (!id || details.has(id)) return
    void window.crumbs.chat(id).then(chat => {
      if (chat) details.set(id, chat)
      else missing.add(id)
      publish()
    })
  }, [id])
  const chat = useSyncExternalStore(subscribe, () => details.get(id) ?? null)
  const isMissing = useSyncExternalStore(subscribe, () => missing.has(id))
  return { chat, isMissing }
}

interface Draft { text: string; items: Item[]; about: ChatSubject | null; focus: number; sendNow: number }

let draft: Draft = { text: '', items: [], about: null, focus: 0, sendNow: 0 }
const setDraft = (next: Draft) => { draft = next; publish() }

export const chatDraft = {
  write(text: string) { setDraft({ ...draft, text }) },
  attach(items: Item[]) {
    const held = new Set(draft.items.map(item => item.id))
    setDraft({ ...draft, items: [...draft.items, ...items.filter(item => !held.has(item.id))] })
  },
  detach(id: string) { setDraft({ ...draft, items: draft.items.filter(item => item.id !== id) }) },
  setAbout(about: ChatSubject | null) { setDraft({ ...draft, about }) },
  focus() { setDraft({ ...draft, focus: draft.focus + 1 }) },
  ask(text: string) { setDraft({ text, items: [], about: null, focus: draft.focus, sendNow: draft.sendNow + 1 }) },
  clear() { setDraft({ text: '', items: [], about: null, focus: draft.focus, sendNow: 0 }) }
}

export function useDraft(): Draft {
  return useSyncExternalStore(subscribe, () => draft)
}
