import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Item, Query } from '@shared/types'
import { Search01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { SearchField } from '@/components/arc/search-field/search-field'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { AddButton } from '@/app/AddButton'
import { useAgentPicker, useBin } from '@/app/actions'
import { useBoardPicker, useStylePicker } from '@/app/pickers'
import { useAppData, useItems } from '@/app/data'
import { itemSequence, morph } from '@/app/morph'
import { chatRoute, navigate } from '@/app/route'
import { Kbd } from '@/components/arc/kbd/kbd'
import { chatDraft } from '@/chat/store'
import type { Route } from '@/app/route'
import { selection } from '@/app/selection'
import { useMenu } from '@/ui/menu'
import { ColorFilter } from './ColorFilter'
import { FILTERS, typesOf } from './filters'
import { FirstRun } from './FirstRun'
import { Masonry, MasonrySkeleton } from './Masonry'
import { SelectionBar } from './SelectionBar'
import { ASK_SLOT, StyleAskCard } from './StyleAsk'
import { TileActionsContext } from './Tile'
import type { TileActions } from './Tile'
import { useSelectAll } from './useSelectAll'
import styles from './Library.module.css'

const COPY_LABELS: Partial<Record<Item['type'], string>> = { video: 'Copy video', sound: 'Copy sound', file: 'Copy file' }
const NO_FILTERS = { q: '', kind: '', color: '', tag: '' } as const

export function useTileActions(items: Item[], extra?: (item: Item) => { label: string; onSelect(): void }[]): TileActions {
  const showMenu = useMenu()
  const pickBoard = useBoardPicker()
  const pickStyle = useStylePicker()
  const pickAgent = useAgentPicker()
  const bin = useBin()
  const latest = useRef({ items, showMenu, pickBoard, pickStyle, pickAgent, bin, extra })
  latest.current = { items, showMenu, pickBoard, pickStyle, pickAgent, bin, extra }

  return useMemo<TileActions>(() => ({
    mode: 'open',
    open(item, picture) {
      morph.from(item.id, picture)
      navigate({ item: item.id })
    },
    menu(item, at) {
      const targets = selection.has(item.id) ? selection.ids() : [item.id]
      const chosen = targets.length > 1 ? latest.current.items.filter(({ id }) => targets.includes(id)) : [item]
      latest.current.showMenu(at, [
        { label: 'Open', onSelect: () => navigate({ item: item.id }) },
        { label: 'Add to board', onSelect: () => latest.current.pickBoard(chosen, at) },
        { label: 'Add to style', onSelect: () => latest.current.pickStyle(chosen, at) },
        ...(chosen.some(({ isPrivate }) => !isPrivate) ? [{ label: 'Send to agent', onSelect: () => void latest.current.pickAgent(targets, at) }] : []),
        ...(item.image || item.media ? [{ label: COPY_LABELS[item.type] ?? 'Copy picture', onSelect: () => void window.crumbs.copyItem(item.id) }] : []),
        ...(item.type === 'file' ? [{ label: 'Show in folder', onSelect: () => void window.crumbs.showInFolder(item.id) }] : []),
        ...(item.url ? [{ label: 'Open original page', onSelect: () => void window.crumbs.openUrl(item.url) }] : []),
        { label: selection.has(item.id) ? 'Deselect' : 'Select', onSelect: () => selection.toggle(item.id) },
        ...(latest.current.extra?.(item) ?? []),
        { label: targets.length > 1 ? `Move ${targets.length} to bin` : 'Move to bin', destructive: true, separatorBefore: true, onSelect: () => latest.current.bin(targets) }
      ])
    },
    addToBoard(items, anchor) { latest.current.pickBoard(items, anchor) },
    retry(item) { void window.crumbs.retryAi(item.id) }
  }), [])
}

export function Library({ route, searchRef }: { route: Route; searchRef: RefObject<HTMLInputElement | null> }) {
  const { tags, suggestion, broughtBackId } = useAppData()
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const [draft, setDraft] = useState(route.q)
  const sent = useRef(route.q)
  const bin = useBin()

  useEffect(() => {
    if (route.q !== sent.current) { sent.current = route.q; setDraft(route.q) }
  }, [route.q])

  useEffect(() => {
    if (draft === sent.current) return
    const timer = setTimeout(() => {
      if (sent.current === draft) return
      sent.current = draft
      navigate({ q: draft }, 'replace')
    }, 160)
    return () => clearTimeout(timer)
  }, [draft])

  useEffect(() => () => selection.clear(), [])

  const query = useMemo<Query>(() => ({
    text: route.q || undefined, nearColor: route.color || undefined, tag: route.tag || undefined
  }), [route.q, route.color, route.tag])
  const types = useMemo(() => typesOf(route.kind), [route.kind])
  const found = useItems(query, types)
  const items = found.items
  const actions = useTileActions(items)
  useSelectAll(found.loadAll)
  const filtered = !!(route.q || route.kind || route.color || route.tag)

  const [asked, setAsked] = useState(suggestion)
  const latestSuggestion = useRef(suggestion)
  latestSuggestion.current = suggestion
  useEffect(() => { if (!suggestion || !found.ready || suggestion.id === broughtBackId) setAsked(suggestion) }, [suggestion, found.ready, broughtBackId])
  useEffect(() => { setAsked(latestSuggestion.current) }, [filtered])
  const asking = asked && !filtered && found.items.length > 0 ? asked : null

  useEffect(() => { itemSequence.set(items.map(item => item.id)) }, [items])
  useEffect(() => { viewport?.scrollTo({ top: 0 }) }, [viewport, query, types])

  function ask() {
    if (!draft.trim()) return
    chatDraft.ask(draft.trim())
    navigate(chatRoute())
  }

  const firstRun = !filtered && found.ready && found.total === 0

  return <TileActionsContext.Provider value={actions}>
    {firstRun ? <div className={styles.blankBar} data-drag /> : <header className={styles.bar} data-drag>
      <div className={styles.search} data-no-drag>
        <SearchField ref={searchRef} label="Search" value={draft} onValueChange={setDraft}
          onKeyDown={event => {
            if (event.key === 'Enter') ask()
            if (event.key === 'Escape') { event.preventDefault(); if (draft) setDraft(''); else event.currentTarget.blur() }
          }} />
        {!draft && <p className={styles.hint} aria-hidden="true"><span>Search, or ask a question and press</span> <Kbd keys="enter" platform="mac" size="sm" /></p>}
      </div>
      <SegmentedControl label="Kind" options={FILTERS} value={route.kind} onValueChange={kind => navigate({ kind }, 'replace')} />
      <ColorFilter value={route.color} onChange={color => navigate({ color }, 'replace')} />
      <AddButton variant="primary" />
    </header>}
    {!firstRun && tags.length > 0 && <div className={styles.tags} role="group" aria-label="Tags">
      {tags.map(tag => <button key={tag} type="button" className={styles.tag} aria-pressed={route.tag === tag} onClick={() => navigate({ tag: route.tag === tag ? '' : tag }, 'replace')}>{tag}</button>)}
    </div>}
    <ScrollArea className={styles.scroll} viewportClassName={styles.viewport} viewportRef={setViewport} fade={0} label="Saved items">
      {!found.ready && <MasonrySkeleton />}
      {firstRun && <FirstRun />}
      {found.ready && found.total === 0 && filtered && <EmptyState className={styles.none} icon={<Icon icon={Search01Icon} size={20} />} title="Nothing matches" description="Try fewer words or remove a filter."
          action={<Button variant="secondary" onClick={() => navigate(NO_FILTERS)}>Show everything</Button>} />}
      {items.length > 0 && <Masonry items={items} viewport={viewport} label="Saved items" onEndReached={found.loadMore} onRemove={bin} dragSelects
        reserved={asking ? ASK_SLOT : undefined} slot={asking && <StyleAskCard suggestion={asking} />} />}
    </ScrollArea>
    <SelectionBar items={items} />
  </TileActionsContext.Provider>
}
