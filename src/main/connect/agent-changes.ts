import type { AgentChange, AgentChangeDone } from '../engine/contract'
import { normalizeTags } from '../engine/text'
import type { SharedLibrary } from './shared-library'

type Group = { id: string; name: string }

function matching<T extends Group>(groups: T[], wanted: string): T | undefined {
  const id = groups.find((group) => group.id === wanted)
  if (id) return id
  const matches = groups.filter(({ name }) => name.toLowerCase() === wanted.toLowerCase())
  if (matches.length > 1) throw new Error('More than one group has this name. Give its id instead.')
  return matches[0]
}

export function named<T extends Group>(groups: T[], wanted: string, kind: string): T {
  const found = matching(groups, wanted)
  if (found) return found
  throw new Error(groups.length ? `There is no ${kind} called ${wanted}. Known: ${groups.map(({ name }) => name).join(', ')}.` : `There is no ${kind} yet.`)
}

export const word = (args: Record<string, unknown>, name: string) => (args[name] as string | undefined)?.trim() ?? ''

export async function changeItems(tool: string, args: Record<string, unknown>, library: SharedLibrary, apply: (change: AgentChange) => Promise<AgentChangeDone | null>) {
  const ids = (args.ids as string[] | undefined)?.map((id) => id.trim()) ?? []
  const result = (done: AgentChangeDone | null) => ({ changed: !!done, count: done?.count ?? 0, changeId: done?.changeId })
  if (tool === 'move_to_bin') return result(await apply({ do: 'bin', ids }))
  if (tool === 'edit_items') {
    const addTags = normalizeTags((args.add_tags ?? []) as string[])
    const removeTags = normalizeTags((args.remove_tags ?? []) as string[])
    if (addTags.some((tag) => removeTags.includes(tag))) throw new Error('Do not add and remove the same tag.')
    return result(await apply({
      do: 'edit', ids, addTags, removeTags,
      ...('title' in args && { title: word(args, 'title') }), ...('note' in args && { note: word(args, 'note') })
    }))
  }
  const kind = args.kind as 'board' | 'style'
  const groups = async (): Promise<Group[]> => kind === 'board' ? library.boards() : library.styles()
  const before = await groups()
  if (tool === 'add_to_group') {
    const name = word(args, 'name').replace(/\s+/g, ' ')
    const existing = matching(before, name)
    const mayCreate = args.create === true
    if (!existing && !mayCreate) throw new Error(`No such ${kind}. Set create to true to create it.`)
    const done = await apply({ do: 'add', kind, name: existing?.id ?? name, ids, mayCreate: !existing && mayCreate })
    const group = named(await groups(), existing?.id ?? name, kind)
    return { ...result(done), group: { id: group.id, name: group.name, kind }, created: !existing }
  }
  const id = word(args, 'groupId')
  if (!before.some((group) => group.id === id)) throw new Error(`There is no ${kind} with this id.`)
  if (tool === 'remove_from_group') return result(await apply({ do: 'remove', kind, name: id, ids }))
  if (tool !== 'rename_group') throw new Error(`Unknown tool: ${tool}`)
  const done = await apply({ do: 'rename', kind, name: id, newName: word(args, 'new_name') })
  const group = (await groups()).find((group) => group.id === id)
  return { ...result(done), group: group && { id, name: group.name, kind } }
}
