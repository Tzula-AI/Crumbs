import type { ChatSubject, Item } from '@shared/types'
import { chatRoute, navigate } from '@/app/route'
import { selection } from '@/app/selection'
import { chatDraft } from './store'

export function askAbout(what: { items?: Item[]; about?: ChatSubject }) {
  if (what.items?.length) chatDraft.attach(what.items)
  if (what.about) chatDraft.setAbout(what.about)
  chatDraft.focus()
  selection.clear()
  if (location.hash.startsWith('#/chat')) navigate({ item: '' })
  else navigate(chatRoute())
}
