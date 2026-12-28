import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatQuestion, Item } from '@shared/types'
import { Clock01Icon, MoreHorizontalIcon, PencilEdit02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { InlineEdit } from '@/components/arc/inline-edit/inline-edit'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { chatRoute, navigate } from '@/app/route'
import { selection } from '@/app/selection'
import { SelectionBar } from '@/library/SelectionBar'
import { overlayOpen } from '@/ui/keys'
import { useMenu } from '@/ui/menu'
import { ChatList, useChatRemoval } from './ChatList'
import { Composer } from './Composer'
import { exampleQuestions } from './examples'
import { Question, Reply } from './Messages'
import { chatDraft, chats, exchangesOf, isBusy, useChat, useChats, useDraft } from './store'
import styles from './Chat.module.css'

export function ChatPage({ chatId }: { chatId: string }) {
  const { chat, isMissing } = useChat(chatId)
  const list = useChats()
  const draft = useDraft()
  const { tags, styles: looks, boards } = useAppData()
  const showMenu = useMenu()
  const removal = useChatRemoval(chatId)
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const [room, setRoom] = useState(0)
  const [problem, setProblem] = useState('')
  const [listOpen, setListOpen] = useState(false)
  const latest = useRef<HTMLElement>(null)
  const busy = isBusy(chat)
  const exchanges = useMemo(() => exchangesOf(chat?.messages ?? []), [chat?.messages])
  const lastQuestion = exchanges.at(-1)?.question.id ?? ''
  const lastReply = exchanges.at(-1)?.reply
  const examples = useMemo(() => exampleQuestions({ tags, styles: looks, boards }), [tags, looks, boards])
  const allItems = useMemo(() => {
    const seen = new Map<string, Item>()
    for (const message of chat?.messages ?? []) for (const item of message.items) seen.set(item.id, item)
    return [...seen.values()]
  }, [chat?.messages])

  function send(question: ChatQuestion) {
    setProblem('')
    chats.send(question).then(
      sent => { chatDraft.clear(); if (sent.id !== chatId) navigate(chatRoute(sent.id), chatId ? 'push' : 'replace') },
      error => setProblem(problemText(error)))
  }
  const sendDraft = () => send({
    chatId: chatId || undefined, text: draft.text.trim(), itemIds: draft.items.length ? draft.items.map(item => item.id) : undefined,
    about: draft.about ? { kind: draft.about.kind, id: draft.about.id } : undefined
  })
  const undo = useCallback((changeId: string) => void chats.undo(chatId, changeId).catch(error => setProblem(problemText(error))), [chatId])
  const retry = useCallback(() => void chats.retry(chatId).catch(error => setProblem(problemText(error))), [chatId])

  useEffect(() => { setProblem(''); selection.clear() }, [chatId])
  const handled = useRef(0)
  useEffect(() => {
    if (!draft.sendNow || handled.current === draft.sendNow || !draft.text.trim()) return
    handled.current = draft.sendNow
    sendDraft()
  }, [draft.sendNow])

  useLayoutEffect(() => {
    if (!viewport) return
    const measure = () => setRoom(viewport.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [viewport])

  const shownChat = useRef('')
  useLayoutEffect(() => {
    if (!viewport || !latest.current || !lastQuestion) return
    const top = latest.current.offsetTop - 8
    viewport.scrollTo({ top, behavior: shownChat.current === chatId ? 'smooth' : 'instant' })
    shownChat.current = chatId
  }, [viewport, lastQuestion, chatId])

  useEffect(() => {
    if (!busy) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || overlayOpen()) return
      event.preventDefault()
      void chats.stop(chatId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, chatId])

  const earlier = (list ?? []).filter(entry => entry.id !== chatId)

  return <>
    <header className={styles.bar} data-drag>
      {chat ? <InlineEdit key={chat.id} as="h1" variant="title" label="Chat name" value={chat.title} className={styles.title} validate={next => next.trim() ? null : 'Give the chat a name'}
        onSave={next => chats.rename(chat.id, next.trim())} /> : <h1 className="sr-only">Chat</h1>}
      {chatId && <span className={styles.tools}>
        <Button variant="secondary" size="sm" onClick={() => navigate(chatRoute())}><Icon icon={PencilEdit02Icon} />New chat</Button>
        {earlier.length > 0 && <Popover open={listOpen} onOpenChange={setListOpen}>
          <Tooltip content="Earlier chats" hidden={listOpen}><PopoverTrigger asChild><Button variant="ghost" size="sm" iconOnly aria-label="Earlier chats"><Icon icon={Clock01Icon} /></Button></PopoverTrigger></Tooltip>
          <PopoverContent align="end" className={styles.listPanel}>
            <ScrollArea maxHeight={380} fade={16}><ChatList list={earlier} currentId={chatId} onOpen={() => setListOpen(false)} /></ScrollArea>
          </PopoverContent>
        </Popover>}
        {chat && <Tooltip content="More"><Button variant="ghost" size="sm" iconOnly aria-label="More" onClick={event => showMenu(event.currentTarget, [
          { label: 'Delete chat', destructive: true, onSelect: () => removal.ask(chat) }
        ])}><Icon icon={MoreHorizontalIcon} /></Button></Tooltip>}
      </span>}
    </header>
    <ScrollArea className={styles.scroll} viewportClassName={styles.viewport} viewportRef={setViewport} fade={24} label="Chat">
      {!chatId && <div className={styles.start}>
        <ul className={styles.examples} aria-label="Questions to try">
          {examples.map(example => <li key={example.text}><button type="button" onClick={() => send({ text: example.text, about: example.about })}>{example.text}</button></li>)}
        </ul>
        {earlier.length > 0 && <section className={styles.earlier} aria-labelledby="earlier-chats">
          <h2 id="earlier-chats">Earlier chats</h2>
          <ChatList list={earlier} currentId="" />
        </section>}
      </div>}
      {chatId && isMissing && <EmptyState className={styles.gone} title="This chat is gone" description="It was deleted." action={<Button variant="secondary" onClick={() => navigate(chatRoute(), 'replace')}>New chat</Button>} />}
      {chat && <div className={styles.thread}>
        {exchanges.map((exchange, index) => {
          const isLast = index === exchanges.length - 1
          return <section key={exchange.question.id} ref={isLast ? latest : undefined} className={styles.exchange} style={isLast && room ? { minHeight: room - 32 } : undefined}>
            <Question message={exchange.question} />
            {exchange.reply && <Reply message={exchange.reply} viewport={viewport} isLast={isLast} boardName={chat.title} onRetry={retry} onUndo={undo} />}
          </section>
        })}
      </div>}
    </ScrollArea>
    {!(chatId && isMissing) && <div className={styles.dock}><Composer isBusy={busy} problem={problem} onSend={sendDraft} onStop={() => void chats.stop(chatId)} /></div>}
    <p className="sr-only" role="status">{lastReply?.state === 'done' ? 'Answer ready' : lastReply?.state === 'stopped' ? 'Stopped' : ''}</p>
    <SelectionBar items={allItems} />
    {removal.dialog}
  </>
}
