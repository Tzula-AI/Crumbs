import { useState } from 'react'
import type { Chat } from '@shared/types'
import { MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { chatRoute, navigate } from '@/app/route'
import { Confirm } from '@/ui/Confirm'
import { dayText } from '@/ui/format'
import { useAskName, useMenu } from '@/ui/menu'
import { chats } from './store'
import styles from './Chat.module.css'

export function useChatRemoval(currentId: string) {
  const { toast } = useToastStack()
  const [doomed, setDoomed] = useState<Chat | null>(null)
  const dialog = <Confirm open={!!doomed} title={`Delete “${doomed?.title ?? ''}”?`} warning="The chat is deleted for good. Everything you saved stays in your library." action="Delete chat"
    onClose={() => setDoomed(null)}
    onConfirm={() => {
      if (!doomed) return
      if (doomed.id === currentId) navigate(chatRoute(), 'replace')
      void chats.remove(doomed.id).catch(error => toast({ type: 'error', title: 'Could not delete the chat', description: problemText(error) }))
    }} />
  return { ask: setDoomed, dialog }
}

export function ChatList({ list, currentId, onOpen }: { list: Chat[]; currentId: string; onOpen?(): void }) {
  const showMenu = useMenu()
  const askName = useAskName()
  const { toast } = useToastStack()
  const removal = useChatRemoval(currentId)
  const failed = (error: unknown) => toast({ type: 'error', title: 'Could not rename the chat', description: problemText(error) })

  return <>
    <ul className={styles.list}>
      {list.map(chat => <li key={chat.id} className={styles.listRow}>
        <button type="button" className={styles.listOpen} aria-current={chat.id === currentId ? 'page' : undefined} onClick={() => { onOpen?.(); navigate(chatRoute(chat.id)) }}>
          <span className={styles.listTitle}>{chat.title}</span>
          <span className={styles.listDay}>{dayText(chat.updatedAt)}</span>
        </button>
        <button type="button" className={styles.listMore} aria-label={`More for ${chat.title}`} onClick={event => {
          const anchor = event.currentTarget
          showMenu(anchor, [
            { label: 'Rename', onSelect: () => askName(anchor, { label: 'Chat name', action: 'Rename', value: chat.title, onSubmit: title => void chats.rename(chat.id, title).catch(failed) }) },
            { label: 'Delete', destructive: true, onSelect: () => removal.ask(chat) }
          ])
        }}><Icon icon={MoreHorizontalIcon} /></button>
      </li>)}
    </ul>
    {removal.dialog}
  </>
}
