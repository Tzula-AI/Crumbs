import { useSyncExternalStore } from 'react'

let selected: ReadonlySet<string> = new Set()
let lastPicked = ''
const listeners = new Set<() => void>()

function publish(next: ReadonlySet<string>) {
  selected = next
  listeners.forEach(listener => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const selection = {
  ids: () => [...selected],
  has: (id: string) => selected.has(id),
  toggle(id: string) {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    lastPicked = id
    publish(next)
  },
  extendTo(id: string, order: string[]) {
    const from = selected.has(lastPicked) ? order.indexOf(lastPicked) : -1
    const to = order.indexOf(id)
    if (from < 0 || to < 0) return selection.toggle(id)
    publish(new Set([...selected, ...order.slice(Math.min(from, to), Math.max(from, to) + 1)]))
  },
  set(ids: Iterable<string>) {
    const next = new Set(ids)
    if (next.size !== selected.size || [...next].some(id => !selected.has(id))) publish(next)
  },
  clear() {
    if (selected.size) publish(new Set())
  },
  keepOnly(existing: Iterable<string>) {
    const allowed = new Set(existing)
    const next = new Set([...selected].filter(id => allowed.has(id)))
    if (next.size !== selected.size) publish(next)
  }
}

export function useIsSelected(id: string): boolean {
  return useSyncExternalStore(subscribe, () => selected.has(id))
}

export function useSelectedCount(): number {
  return useSyncExternalStore(subscribe, () => selected.size)
}
