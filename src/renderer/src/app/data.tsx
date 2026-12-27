import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Board, HexColor, Item, Query, Settings, SettingsPatch } from '@shared/types'

const PAGE = 400

interface AppData {
  boards: Board[]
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

  useEffect(() => {
    const load = () => {
      void window.crumbs.boards().then(setBoards)
      void window.crumbs.mostUsedTags(14).then(found => setTags(found.map(entry => entry.tag)))
      void window.crumbs.query({ limit: 300 }).then(result => setPalette(libraryPalette(result.items)))
    }
    load()
    void window.crumbs.settings().then(setSettings)
    return window.crumbs.onLibraryChange(load)
  }, [])

  const saveSettings = useCallback(async (patch: SettingsPatch) => {
    const next = await window.crumbs.updateSettings(patch)
    setSettings(next)
    return next
  }, [])

  const value = useMemo(() => ({ boards, settings, tags, palette, saveSettings }), [boards, settings, tags, palette, saveSettings])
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
}

export function useItems(query: Query | null): ItemsResult {
  const key = query ? JSON.stringify(query) : ''
  const [state, setState] = useState<{ key: string; items: Item[]; total: number; ready: boolean }>({ key: '', items: [], total: 0, ready: false })
  const wanted = useRef(PAGE)
  const latest = useRef(0)

  const load = useCallback((limit: number) => {
    if (!key) return
    const ticket = ++latest.current
    void window.crumbs.query({ ...(JSON.parse(key) as Query), limit, offset: 0 }).then(result => {
      if (ticket !== latest.current) return
      setState(previous => ({ key, items: keepIdentity(previous.items, result.items), total: result.total, ready: true }))
    })
  }, [key])

  useEffect(() => {
    wanted.current = PAGE
    load(PAGE)
    return window.crumbs.onLibraryChange(() => load(wanted.current))
  }, [load])

  const loadMore = useCallback(() => {
    if (state.key !== key || state.items.length >= state.total || wanted.current > state.items.length) return
    wanted.current = state.items.length + PAGE
    load(wanted.current)
  }, [key, load, state.items.length, state.key, state.total])

  return { items: state.items, total: state.total, ready: state.ready, loadMore }
}
