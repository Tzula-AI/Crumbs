import { useSyncExternalStore } from 'react'
import type { HexColor, ItemType } from '@shared/types'

export interface Route {
  view: 'library' | 'boards' | 'board'
  boardId: string
  q: string
  type: ItemType | ''
  color: HexColor | ''
  tag: string
  ask: boolean
  item: string
  settings: boolean
}

const TYPES: readonly string[] = ['image', 'music', 'link', 'note']

export function parseRoute(hash: string): Route {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?')
  const params = new URLSearchParams(search)
  const [head, boardId = ''] = path.split('/')
  const type = params.get('type') ?? ''
  const color = params.get('color') ?? ''
  return {
    view: head === 'board' && boardId ? 'board' : head === 'boards' ? 'boards' : 'library',
    boardId: head === 'board' ? decodeURIComponent(boardId) : '',
    q: params.get('q') ?? '',
    type: TYPES.includes(type) ? (type as ItemType) : '',
    color: /^[0-9a-f]{6}$/i.test(color) ? `#${color.toLowerCase()}` : '',
    tag: params.get('tag') ?? '',
    ask: params.has('ask'),
    item: params.get('item') ?? '',
    settings: params.has('settings')
  }
}

export function formatRoute(route: Route): string {
  const params = new URLSearchParams()
  if (route.view === 'library') {
    if (route.q) params.set('q', route.q)
    if (route.type) params.set('type', route.type)
    if (route.color) params.set('color', route.color.slice(1))
    if (route.tag) params.set('tag', route.tag)
    if (route.ask && route.q) params.set('ask', '1')
  }
  if (route.item) params.set('item', route.item)
  if (route.settings) params.set('settings', '1')
  const path = route.view === 'board' ? `board/${encodeURIComponent(route.boardId)}` : route.view === 'boards' ? 'boards' : ''
  const search = params.toString()
  return `#/${path}${search ? `?${search}` : ''}`
}

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify)
  window.addEventListener('popstate', notify)
  return () => {
    window.removeEventListener('hashchange', notify)
    window.removeEventListener('popstate', notify)
  }
}

let cached: { hash: string; route: Route } = { hash: '\0', route: parseRoute('') }
function currentRoute(): Route {
  if (cached.hash !== location.hash) cached = { hash: location.hash, route: parseRoute(location.hash) }
  return cached.route
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, currentRoute)
}

export function navigate(patch: Partial<Route>, mode: 'push' | 'replace' = 'push') {
  const next = formatRoute({ ...currentRoute(), ...patch })
  if (next === (location.hash || '#/')) return
  if (mode === 'replace') history.replaceState(null, '', next)
  else history.pushState(null, '', next)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export const LIBRARY_HOME: Partial<Route> = { view: 'library', boardId: '', q: '', type: '', color: '', tag: '', ask: false, item: '' }
