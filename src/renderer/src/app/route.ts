import { useSyncExternalStore } from 'react'
import type { HexColor } from '@shared/types'
import { FILTERS } from '@/library/filters'

export interface Route {
  view: 'library' | 'chat' | 'styles' | 'style' | 'review' | 'boards' | 'board' | 'bin'
  boardId: string
  chatId: string
  styleId: string
  q: string
  kind: string
  color: HexColor | ''
  tag: string
  item: string
  markup: '' | 'new' | 'saved'
  settings: boolean
  tutorial: boolean
}

const PLAIN_VIEWS: readonly string[] = ['chat', 'styles', 'review', 'boards', 'bin']

export function parseRoute(hash: string): Route {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?')
  const params = new URLSearchParams(search)
  const [head, id = ''] = path.split('/')
  const kind = params.get('kind') ?? ''
  const color = params.get('color') ?? ''
  return {
    view: (head === 'board' || head === 'style') && id ? head : PLAIN_VIEWS.includes(head) ? head as Route['view'] : 'library',
    boardId: head === 'board' ? decodeURIComponent(id) : '',
    styleId: head === 'style' ? decodeURIComponent(id) : '',
    chatId: head === 'chat' ? decodeURIComponent(id) : '',
    q: params.get('q') ?? '',
    kind: FILTERS.some(filter => filter.value === kind) ? kind : '',
    color: /^[0-9a-f]{6}$/i.test(color) ? `#${color.toLowerCase()}` : '',
    tag: params.get('tag') ?? '',
    item: params.get('item') ?? '',
    markup: !params.get('item') || !params.has('markup') ? '' : params.get('markup') === 'new' ? 'new' : 'saved',
    settings: params.has('settings'),
    tutorial: params.has('tutorial')
  }
}

export function formatRoute(route: Route): string {
  const params = new URLSearchParams()
  if (route.view === 'library') {
    if (route.q) params.set('q', route.q)
    if (route.kind) params.set('kind', route.kind)
    if (route.color) params.set('color', route.color.slice(1))
    if (route.tag) params.set('tag', route.tag)
  }
  if (route.item) params.set('item', route.item)
  if (route.item && route.markup) params.set('markup', route.markup)
  if (route.settings) params.set('settings', '1')
  if (route.tutorial) params.set('tutorial', '1')
  const path = route.view === 'board' ? `board/${encodeURIComponent(route.boardId)}` : route.view === 'style' ? `style/${encodeURIComponent(route.styleId)}` : route.view === 'chat' && route.chatId ? `chat/${encodeURIComponent(route.chatId)}` : route.view === 'library' ? '' : route.view
  const search = params.toString()
  return `#/${path}${search ? `?${search}` : ''}`
}

let cached: { hash: string; route: Route } = { hash: '\0', route: parseRoute('') }
function currentRoute(): Route {
  if (cached.hash !== location.hash) cached = { hash: location.hash, route: parseRoute(location.hash) }
  return cached.route
}

let hold: { route: Route; mayLeave: () => boolean } | null = null
const isHeldFrom = (next: Route) => !!hold && (next.item !== hold.route.item || !next.markup || next.tutorial) && !hold.mayLeave()

export function holdRoute(mayLeave: () => boolean): () => void {
  hold = { route: currentRoute(), mayLeave }
  return () => { hold = null }
}

const subscribe = (notify: () => void) => {
  const onStep = () => {
    if (hold && isHeldFrom(parseRoute(location.hash))) history.pushState(null, '', formatRoute(hold.route))
    notify()
  }
  window.addEventListener('hashchange', onStep)
  window.addEventListener('popstate', onStep)
  return () => {
    window.removeEventListener('hashchange', onStep)
    window.removeEventListener('popstate', onStep)
  }
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, currentRoute)
}

export function navigate(patch: Partial<Route>, mode: 'push' | 'replace' = 'push') {
  const wanted = { ...currentRoute(), ...patch }
  if (isHeldFrom(wanted)) return
  const next = formatRoute(wanted)
  if (next === (location.hash || '#/')) return
  if (mode === 'replace') history.replaceState(null, '', next)
  else history.pushState(null, '', next)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export const LIBRARY_HOME: Partial<Route> = { view: 'library', boardId: '', styleId: '', chatId: '', q: '', kind: '', color: '', tag: '', item: '', markup: '' }

export function placeRoute(view: 'styles' | 'review' | 'boards' | 'bin'): Partial<Route> {
  return { view, boardId: '', styleId: '', item: '' }
}

export function chatRoute(chatId = ''): Partial<Route> {
  return { view: 'chat', chatId, boardId: '', styleId: '', item: '' }
}

export function boardRoute(boardId: string): Partial<Route> {
  return { view: 'board', boardId, styleId: '', item: '' }
}

export function styleRoute(styleId: string): Partial<Route> {
  return { view: 'style', styleId, boardId: '', item: '' }
}
