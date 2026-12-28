import { useEffect, useState } from 'react'
import type { StyleSuggestion } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { InlineEdit } from '@/components/arc/inline-edit/inline-edit'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'
import { LIBRARY_HOME, navigate, styleRoute } from '@/app/route'
import { selection, useSelectedCount } from '@/app/selection'
import board from '@/boards/BoardCanvas.module.css'
import page from '@/boards/BoardsPage.module.css'
import lib from '@/library/Library.module.css'
import { Masonry } from '@/library/Masonry'
import { useDeclineSuggestion } from '@/library/StyleAsk'
import { TileActionsContext } from '@/library/Tile'
import type { TileActions } from '@/library/Tile'
import about from './StylePage.module.css'

const REVIEWING: TileActions = { mode: 'review', open() {}, menu() {}, addToBoard() {}, retry() {} }

function Review({ suggestion }: { suggestion: StyleSuggestion }) {
  const { forgetSuggestion } = useAppData()
  const { toast } = useToastStack()
  const decline = useDeclineSuggestion()
  const kept = useSelectedCount()
  const [name, setName] = useState(suggestion.name)
  const [description, setDescription] = useState(suggestion.description)
  const [creating, setCreating] = useState(false)
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    selection.set(suggestion.items.map(item => item.id))
    return () => selection.clear()
  }, [suggestion])

  async function create() {
    setCreating(true)
    try {
      const style = await window.crumbs.acceptStyle(suggestion.id, { name, description, itemIds: selection.ids() })
      forgetSuggestion()
      navigate(styleRoute(style.id), 'replace')
      toast({ type: 'success', title: `Created ${style.name}` })
    } catch (error) {
      setCreating(false)
      toast({ type: 'error', title: 'Could not create the style', description: problemText(error) })
    }
  }

  return <TileActionsContext.Provider value={REVIEWING}>
    <header className={board.bar} data-drag>
      <InlineEdit as="h1" variant="title" label="Style name" value={name} className={board.title} validate={next => next.trim() ? null : 'Give the style a name'} onSave={next => setName(next.trim())} />
      <span className={board.tools} data-glass="bar">
        <Button variant="ghost" size="sm" onClick={() => decline(suggestion, 'never')}>Don’t suggest this</Button>
        <Button variant="ghost" size="sm" onClick={() => decline(suggestion, 'later')}>Not now</Button>
        <Button size="sm" disabled={!kept} loading={creating} onClick={() => void create()}>Create style</Button>
      </span>
    </header>
    <ScrollArea className={lib.scroll} viewportClassName={lib.viewport} viewportRef={setViewport} fade={0} label="Pictures in this style">
      <div className={about.about}>
        <InlineEdit as="p" variant="body" multiline label="Description" value={description} placeholder="Describe this look" className={about.description} onSave={next => setDescription(next.trim())} />
      </div>
      <Masonry items={suggestion.items} viewport={viewport} label="Pictures in this style" />
    </ScrollArea>
  </TileActionsContext.Provider>
}

export function StyleReview() {
  const { suggestion } = useAppData()
  if (suggestion) return <Review key={suggestion.id} suggestion={suggestion} />
  return <>
    <header className={page.bar} data-drag />
    <EmptyState className={page.none} title="Nothing to review" description="Crumbs asks here when it notices a look you keep saving."
      action={<Button variant="secondary" onClick={() => navigate(LIBRARY_HOME)}>Open library</Button>} />
  </>
}
