import type { Item } from '@shared/types'
import type { Engine } from '../engine/contract'
import type { Note } from './in-progress'

export const HOLD_AGAIN_MS = 60_000

export async function savedItems(saves: readonly Promise<Item>[]): Promise<Item[]> {
  return (await Promise.allSettled(saves)).flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
}

export function startNote(saves: Promise<Item>[], hold: (id: string, note: Note) => void): Note {
  const note: Note = {
    saves, draft: { note: '', boardId: '', isPrivate: false }, markingPrivate: Promise.resolve(),
    holding: setInterval(() => saves.forEach((saving) => void saving.then(({ id }) => hold(id, note), () => {})), HOLD_AGAIN_MS)
  }
  return note
}

export async function markPrivate(engine: Pick<Engine, 'update'>, saves: readonly Promise<Item>[], isPrivate: boolean): Promise<void> {
  await Promise.all(saves.map(async (saving) => engine.update((await saving).id, { isPrivate })))
}

export async function keepDraft(engine: Pick<Engine, 'update' | 'addToBoard' | 'releaseAi'>, { saves, draft, markingPrivate }: Note): Promise<void> {
  const { boardId, isPrivate } = draft
  const words = draft.note.trim()
  const items = await savedItems(saves)
  if (!items.length) return
  await markingPrivate
  for (const { id, note } of items) {
    if (isPrivate) await engine.update(id, { isPrivate })
    if (words) await engine.update(id, { note: note ? `${note}\n\n${words}` : words })
  }
  if (boardId) await engine.addToBoard(boardId, items.map(({ id }) => id))
  for (const { id } of items) engine.releaseAi(id)
}
