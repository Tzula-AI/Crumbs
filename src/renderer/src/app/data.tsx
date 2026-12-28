import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Board, HexColor, Item, ItemType, Query, Settings, SettingsPatch, Style, StyleSuggestion } from '@shared/types'

const PAGE = 400

const SUGGESTION_REST_MS = 60_000

interface AppData {
  boards: Board[]
  styles: Style[]
  suggestion: StyleSuggestion | null
  hasBinned: boolean
  forgetSuggestion(): void
  broughtBackId: string
  bringBackSuggestion(suggestion: StyleSuggestion): void
  settings: Settings | null
  tags: string[]
  palette: HexColor[]
  saveSettings(patch: SettingsPatch): Promise<Settings>
}

const AppDataContext = createContext<AppData | null>(null)

function hueOf(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  const r = (value >> 16 & 255) / 255, g = (value >> 8 & 255) / 255, b = (value & 255) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  if (max - min < 0.08) return 360 + max
  const hue = max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4
  return hue * 60
}

function libraryPalette(items: Item[]): HexColor[] {
  const groups = new Map<number, { color: HexColor; count: number }>()
  for (const item of items) {
    for (const color of item.colorsByDominance.slice(0, 3)) {
      const value = parseInt(color.slice(1), 16)
      const key = (value >> 16 & 224) << 16 | (value >> 8 & 224) << 8 | value & 224
      const group = groups.get(key)
      if (group) group.count++
      else groups.set(key, { color, count: 1 })
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 21).map(group => group.color).sort((a, b) => hueOf(a) - hueOf(b))
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [boards, setBoards] = useState<Board[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [palette, setPalette] = useState<HexColor[]>([])
  const [styles, setStyles] = useState<Style[]>([])
  const [suggestion, setSuggestion] = useState<StyleSuggestion | null>(null)
  const [broughtBackId, setBroughtBackId] = useState('')
  const [hasBinned, setHasBinned] = useState(false)
  const looking = useRef({ busy: false, restUntil: 0 })

  const lookForSuggestion = useCallback(() => {
    const now = looking.current
    if (now.busy || Date.now() < now.restUntil) return
    now.busy = true
    void window.crumbs.styleSuggestion().then(next => setSuggestion(previous => previous && next && previous.id === next.id && previous.items.length === next.items.length ? previous : next), () => undefined).finally(() => {
      now.busy = false
      now.restUntil = Date.now() + SUGGESTION_REST_MS
    })
  }, [])

  const forgetSuggestion = useCallback(() => {
    setSuggestion(null)
    looking.current.restUntil = 0
  }, [])

  const bringBackSuggestion = useCallback((declined: StyleSuggestion) => {
    setSuggestion(declined)
    setBroughtBackId(declined.id)
  }, [])

  useEffect(() => {
    const load = () => {
      void window.crumbs.boards().then(setBoards)
      void window.crumbs.styles().then(setStyles)
      void window.crumbs.query({ isInBin: true, limit: 1 }).then(found => setHasBinned(found.total > 0))
      lookForSuggestion()
      void window.crumbs.mostUsedTags(14).then(found => setTags(found.map(entry => entry.tag)))
      void window.crumbs.query({ limit: 300 }).then(result => setPalette(libraryPalette(result.items)))
    }
    load()
    void window.crumbs.settings().then(setSettings)
    return window.crumbs.onLibraryChange(load)
  }, [lookForSuggestion])

  const saveSettings = useCallback(async (patch: SettingsPatch) => {
    const next = await window.crumbs.updateSettings(patch)
    setSettings(next)
    return next
  }, [])

  const value = useMemo(() => ({ boards, styles, suggestion, hasBinned, forgetSuggestion, broughtBackId, bringBackSuggestion, settings, tags, palette, saveSettings }), [boards, styles, suggestion, hasBinned, forgetSuggestion, broughtBackId, bringBackSuggestion, settings, tags, palette, saveSettings])
  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
}

export function useAppData(): AppData {
  const value = useContext(AppDataContext)
  if (!value) throw new Error('useAppData needs AppDataProvider')
  return value
}

function sameItem(a: Item, b: Item) {
  return a.title === b.title && a.note === b.note && a.ai === b.ai && a.aiError === b.aiError && a.aiSummary === b.aiSummary && a.thumb === b.thumb
    && a.image === b.image && a.width === b.width && a.height === b.height && a.artist === b.artist && a.source === b.source && a.url === b.url
    && a.tags.join('\n') === b.tags.join('\n') && a.boardIds.join('\n') === b.boardIds.join('\n') && a.colorsByDominance.join() === b.colorsByDominance.join()
    && a.styleIds.join('\n') === b.styleIds.join('\n') && a.media === b.media && a.durationMs === b.durationMs && a.fileName === b.fileName && a.mime === b.mime
    && a.pages.length === b.pages.length && a.waveform.length === b.waveform.length && a.isPrivate === b.isPrivate && a.binnedAt === b.binnedAt
}

export function keepIdentity(previous: Item[], next: Item[]): Item[] {
  const known = new Map(previous.map(item => [item.id, item]))
  return next.map(item => {
    const before = known.get(item.id)
    return before && sameItem(before, item) ? before : item
  })
}

export interface ItemsResult {
  items: Item[]
  total: number
  ready: boolean
  loadMore(): void
  loadAll(): Promise<Item[]>
}

const ALL_TYPES: ItemType[] = []

export function useItems(query: Query | null, types: ItemType[] = ALL_TYPES): ItemsResult {
  const key = query ? JSON.stringify([query, types]) : ''
  const [state, setState] = useState<{ key: string; items: Item[]; total: number; ready: boolean }>({ key: '', items: [], total: 0, ready: false })
  const wanted = useRef(PAGE)
  const latest = useRef(0)

  const load = useCallback(async (limit: number): Promise<Item[]> => {
    if (!key) return []
    const ticket = ++latest.current
    const [wantedQuery, wantedTypes] = JSON.parse(key) as [Query, ItemType[]]
    const result = await window.crumbs.query({ ...wantedQuery, types: wantedTypes, limit })
    if (ticket !== latest.current) return []
    setState(previous => ({ key, items: keepIdentity(previous.items, result.items), total: result.total, ready: result.items.length > 0 || !result.isPending }))
    return result.items
  }, [key])

  useEffect(() => {
    wanted.current = PAGE
    void load(PAGE)
    return window.crumbs.onLibraryChange(() => void load(wanted.current))
  }, [load])

  const loadMore = useCallback(() => {
    if (state.key !== key || state.items.length >= state.total || wanted.current > state.items.length) return
    wanted.current = state.items.length + PAGE
    void load(wanted.current)
  }, [key, load, state.items.length, state.key, state.total])

  const loadAll = useCallback(async () => {
    if (state.key !== key) return []
    if (state.items.length >= state.total) return state.items
    wanted.current = Math.max(wanted.current, state.total)
    return load(wanted.current)
  }, [key, load, state.items, state.key, state.total])

  return { items: state.items, total: state.total, ready: state.ready, loadMore, loadAll }
}
