import type { Chat, ChatDetail, ChatMessage, ChatQuestion, CrumbsApi, Item } from '@shared/types'

const DAY = 24 * 3600_000

interface Library {
  scenario: ReadonlySet<string>
  items(): Item[]
  matches(item: Item, text: string): boolean
  aiReady(): boolean
  changed(): void
  makeBoard(name: string, ids: string[]): string
  removeBoard(id: string): void
  nameOf(about: NonNullable<ChatQuestion['about']>): string | undefined
}

type ChatMethods = Pick<CrumbsApi, 'chats' | 'chat' | 'sendToChat' | 'retryChat' | 'undoChatChange' | 'stopChat' | 'renameChat' | 'deleteChat' | 'onChatMessage'>

export function makeFakeChat({ scenario, items, matches, aiReady, changed, makeBoard, removeBoard, nameOf }: Library): ChatMethods {
  let counter = 5000
  const picked = (ids: string[]) => ids.map(id => items().find(item => item.id === id)).filter(item => item !== undefined)
  const chatListeners = new Set<Parameters<CrumbsApi['onChatMessage']>[0]>()
  const chatRecords: ChatDetail[] = []
  const chatRuns = new Map<string, { stop(): void }>()
  const failedOnce = new Set<string>()
  const KEEP_SAVING = ['player', 'glass', 'press', 'keys', 'no-soft', 'index', 'stack', 'sofa', 'vases', 'desk', 'rain']
  const SLOW_MORNING = ['sofa', 'vases', 'rain', 'palette', 'bedroom', 'desk', 'hills']
  const startedAt = Date.now()
  const WARMER = ['sofa', 'vases', 'desk', 'dial', 'clay']

  function replyTo(question: ChatQuestion, earlier: ChatMessage[]): Pick<ChatMessage, 'text' | 'items'> & Partial<ChatMessage> {
    const asked = question.text.toLowerCase()
    if (/moodboard/.test(asked) && !question.about) {
      const chosen = [...items().filter(item => item.createdAt > startedAt), ...picked(SLOW_MORNING)]
      const id = makeBoard('Slow Sunday morning', chosen.map(item => item.id))
      return {
        text: 'Rust and ochre lead, sage cools them down, and everything sits in low morning light.\n\nThree ideas of mine to take it further:\n\n- **One low lamp** by the chair, and no ceiling light.\n- **Raw linen** at the window, so the light turns soft.\n- **Rain on a tin roof** playing quietly. You already saved the sound.',
        items: chosen,
        changes: [{ id: `x${++counter}`, text: `Made the board Slow Sunday morning with ${chosen.length} things`, group: { kind: 'board', id, name: 'Slow Sunday morning' }, isUndone: false }]
      }
    }
    if (question.itemIds?.length || question.about) {
      const given = question.about ? items().filter(item => (question.about!.kind === 'board' ? item.boardIds : item.styleIds).includes(question.about!.id)) : picked(question.itemIds!)
      return {
        text: `These ${given.length === 1 ? 'is one save' : `${given.length} saves`} share more than a subject.\n\n- **Colour**: ${given[0]?.colorsByDominance.slice(0, 2).join(' and ') ?? 'muted tones'} lead, with one accent.\n- **Shape**: large simple forms and a lot of empty room.\n\nThree more from your library sit close to them.`,
        items: items().filter(item => !given.includes(item) && given.some(one => one.tags.some(tag => item.tags.includes(tag)))).slice(0, 3)
      }
    }
    if (asked.includes('keep saving')) return {
      text: 'Three things come back again and again.\n\n1. **Soft, glossy interfaces**: pale surfaces with one wet looking control. Four of your last ten saves.\n2. **Loud type**: black capitals stretched edge to edge on yellow and red.\n3. **Warm rooms**: rust, ochre and sage, mostly for the office corner.\n\nYou also keep one quiet sound next to them: rain on a tin roof.',
      items: picked(KEEP_SAVING)
    }
    if (asked.includes('warmer')) return {
      text: 'These five. The **rust sofa** and the **terracotta vases** carry most of the warmth, and the desk tour has the same morning light. The thermostat dial is the only interface that joins them, because of its peach ring.',
      items: picked(WARMER)
    }
    const words = asked.split(/\W+/).filter(word => word.length > 3)
    const based = items().filter(item => words.some(word => matches(item, word))).slice(0, 6)
    if (!based.length) return { text: earlier.length ? 'Nothing else you have saved covers that.' : 'Nothing you have saved covers that yet.', items: [] }
    return { text: `${based.length === 1 ? 'One save fits' : `${based.length} saves fit`}. **${based[0].title}** is the closest, and the rest share its ${based[0].tags[0] ?? 'look'}.`, items: based }
  }

  function runChat(chat: ChatDetail, question: ChatQuestion) {
    const answer: ChatMessage = { id: `m${++counter}`, from: 'crumbs', text: '', items: [], attachedItems: [], changes: [], about: null, state: 'searching', error: '', createdAt: Date.now() }
    const earlier = chat.messages.filter(message => message.from === 'crumbs')
    chat.messages = [...chat.messages, answer]
    let current = answer
    let timer = 0
    const tell = (patch: Partial<ChatMessage>) => {
      current = { ...current, ...patch }
      chat.messages = chat.messages.map(message => message.id === current.id ? current : message)
      chat.updatedAt = Date.now()
      chatListeners.forEach(listener => listener({ chatId: chat.id, message: current }))
    }
    const end = (patch: Partial<ChatMessage>) => { clearTimeout(timer); chatRuns.delete(chat.id); tell(patch) }
    chatRuns.set(chat.id, { stop: () => end({ state: 'stopped' }) })
    timer = window.setTimeout(() => {
      if (!aiReady()) return end({ state: 'failed', error: 'AI is off. Turn it on in Settings, then try again.' })
      if (scenario.has('chatfail') && !failedOnce.has(chat.id)) { failedOnce.add(chat.id); return end({ state: 'failed', text: scenario.has('chatdropped') ? 'Three things come back again and' : '', error: 'The AI service did not answer. Check your connection, then try again.' }) }
      const reply = replyTo(question, earlier)
      const words = reply.text.split(/(?<= )/)
      let sent = 0
      tell({ ...reply, text: '', state: 'writing' })
      changed()
      const step = () => {
        sent = Math.min(words.length, sent + 2)
        if (sent === words.length) return end({ state: 'done', text: reply.text })
        tell({ text: words.slice(0, sent).join('') })
        timer = window.setTimeout(step, scenario.has('chatslow') ? 260 : 45)
      }
      step()
    }, scenario.has('chatsearching') ? 600_000 : 800)
  }

  if (scenario.has('chats')) {
    const past = (id: string, title: string, days: number, question: string, ids: string[], text: string) => chatRecords.push({
      id, title, updatedAt: Date.now() - days * DAY, messages: [
        { id: `${id}-q`, from: 'person', text: question, items: [], attachedItems: [], changes: [], about: null, state: 'done', error: '', createdAt: Date.now() - days * DAY },
        { id: `${id}-a`, from: 'crumbs', text, items: picked(ids), attachedItems: [], changes: [], about: null, state: 'done', error: '', createdAt: Date.now() - days * DAY }
      ]
    })
    past('c-posters', 'Posters with one big shape', 1, 'Which posters use one big shape?', ['clay', 'no-soft', 'stack'], 'Three do. The **ceramics fair poster** sets one oversized circle against tilted bars, and the two type posters let a single word fill the sheet.')
    past('c-office', 'Colours for the office corner', 4, 'What colours did I save for the office?', ['sofa', 'vases', 'bedroom'], 'Rust, ochre and sage. The rust sofa and the terracotta vases carry the warm side.')
    past('c-sounds', 'Quiet sounds', 9, 'Which sounds are quiet?', ['rain', 'radiator'], 'Two: rain on a tin roof and the radiator ticking in an empty office.')
  }

  return {
    async chats(): Promise<Chat[]> {
      return chatRecords.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })).sort((x, y) => y.updatedAt - x.updatedAt)
    },
    async chat(id) {
      const found = chatRecords.find(chat => chat.id === id)
      return found ? { ...found } : null
    },
    async sendToChat(question) {
      if (!question.text.trim()) throw new Error('Write a question first.')
      if ((question.itemIds?.length ?? 0) > 12) throw new Error('Ask about 12 saved items at most.')
      let chat = chatRecords.find(entry => entry.id === question.chatId)
      if (!chat) {
        chat = { id: `c${++counter}`, title: question.text.length > 48 ? `${question.text.slice(0, 46).trimEnd()}…` : question.text, updatedAt: Date.now(), messages: [] }
        chatRecords.push(chat)
      }
      const subject = question.about ? nameOf(question.about) : undefined
      chat.messages = [...chat.messages, {
        id: `m${++counter}`, from: 'person', text: question.text, items: [], attachedItems: picked(question.itemIds ?? []), changes: [],
        about: question.about && subject ? { ...question.about, name: subject } : null, state: 'done', error: '', createdAt: Date.now()
      }]
      runChat(chat, question)
      changed()
      return { ...chat }
    },
    async retryChat(chatId) {
      const chat = chatRecords.find(entry => entry.id === chatId)
      if (!chat) throw new Error('That chat is gone.')
      const asked = chat.messages.findLast(message => message.from === 'person')!
      chat.messages = chat.messages.slice(0, chat.messages.indexOf(asked) + 1)
      runChat(chat, { text: asked.text, itemIds: asked.attachedItems.map(item => item.id), about: asked.about ?? undefined })
      return { ...chat }
    },
    async undoChatChange(chatId, changeId) {
      const chat = chatRecords.find(entry => entry.id === chatId)
      if (!chat) throw new Error('That chat is gone.')
      chat.messages = chat.messages.map(message => ({
        ...message,
        changes: message.changes.map(change => {
          if (change.id !== changeId) return change
          if (change.group) removeBoard(change.group.id)
          return { ...change, isUndone: true, group: null }
        })
      }))
      changed()
      return { ...chat }
    },
    async stopChat(chatId) { chatRuns.get(chatId)?.stop() },
    async renameChat(id, title) {
      const chat = chatRecords.find(entry => entry.id === id)
      if (chat) chat.title = title
      changed()
    },
    async deleteChat(id) {
      chatRuns.get(id)?.stop()
      const at = chatRecords.findIndex(entry => entry.id === id)
      if (at >= 0) chatRecords.splice(at, 1)
      changed()
    },
    onChatMessage(cb) { chatListeners.add(cb); return () => { chatListeners.delete(cb) } }
  }
}
