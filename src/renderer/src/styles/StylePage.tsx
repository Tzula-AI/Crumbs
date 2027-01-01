import { useEffect, useMemo, useState } from 'react'
import type { Query, Style } from '@shared/types'
import { MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { InlineEdit } from '@/components/arc/inline-edit/inline-edit'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { AddButton } from '@/app/AddButton'
import { problemText, useBin } from '@/app/actions'
import { useItems } from '@/app/data'
import { itemSequence } from '@/app/morph'
import { LIBRARY_HOME, boardRoute, navigate, placeRoute } from '@/app/route'
import { selection } from '@/app/selection'
import board from '@/boards/BoardCanvas.module.css'
import { TakenOff } from '@/item/TakenWords'
import view from '@/item/ItemView.module.css'
import { useTileActions } from '@/library/Library'
import lib from '@/library/Library.module.css'
import { Masonry, MasonrySkeleton } from '@/library/Masonry'
import { SelectionBar } from '@/library/SelectionBar'
import { TileActionsContext } from '@/library/Tile'
import { useSelectAll } from '@/library/useSelectAll'
import { useMenu } from '@/ui/menu'
import { itemIdsIn, useDeleteStyle } from './styleActions'
import { askAbout } from '@/chat/ask'
import styles from './StylePage.module.css'

export function StylePage({ styleId }: { styleId: string }) {
  const { toast } = useToastStack()
  const showMenu = useMenu()
  const deleteStyle = useDeleteStyle()
  const bin = useBin()
  const [style, setStyle] = useState<Style | null>(null)
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const query = useMemo<Query>(() => ({ styleId }), [styleId])
  const found = useItems(query)
  const actions = useTileActions(found.items, item => [{ label: 'Remove from this style', onSelect: () => void window.crumbs.removeFromStyle(styleId, selection.has(item.id) ? selection.ids() : [item.id]) }])

  useSelectAll(found.loadAll)

  useEffect(() => {
    let current = true
    const load = () => void window.crumbs.style(styleId).then(next => {
      if (!current) return
      if (next) setStyle(next)
      else navigate(placeRoute('styles'), 'replace')
    })
    load()
    const stop = window.crumbs.onLibraryChange(load)
    return () => { current = false; stop() }
  }, [styleId])

  useEffect(() => { itemSequence.set(found.items.map(item => item.id)) }, [found.items])
  useEffect(() => () => selection.clear(), [])

  const failed = (error: unknown) => { toast({ type: 'error', title: 'Could not save your change', description: problemText(error) }); throw error }

  async function makeBoard(from: Style) {
    try {
      const made = await window.crumbs.createBoard(from.name, await itemIdsIn(from))
      toast({ type: 'success', title: `Made the board ${made.name}`, action: { label: 'Open board', onClick: () => navigate(boardRoute(made.id)) } })
    } catch (error) {
      toast({ type: 'error', title: 'Could not make the board', description: problemText(error) })
    }
  }

  return <TileActionsContext.Provider value={actions}>
    <header className={board.bar} data-drag>
      {style && <InlineEdit as="h1" variant="title" label="Style name" value={style.name} className={board.title} validate={next => next.trim() ? null : 'Give the style a name'}
        onSave={next => window.crumbs.updateStyle(styleId, { name: next.trim() }).then(setStyle, failed)} />}
      {style && <span className={board.tools}>
        <AddButton />
        <Button variant="secondary" size="sm" disabled={!found.items.length} onClick={() => askAbout({ about: { kind: 'style', id: style.id, name: style.name } })}>Ask about this</Button>
        <Button variant="secondary" size="sm" disabled={!found.items.length} onClick={() => void makeBoard(style)}>Make a board</Button>
        <Tooltip content="More"><Button variant="ghost" size="sm" iconOnly aria-label="More" onClick={event => showMenu(event.currentTarget, [
          { label: 'Delete style', destructive: true, onSelect: () => void deleteStyle(style, true) }
        ])}><Icon icon={MoreHorizontalIcon} /></Button></Tooltip>
      </span>}
    </header>
    <ScrollArea className={lib.scroll} viewportClassName={lib.viewport} viewportRef={setViewport} fade={0} label={style ? `Saved in ${style.name}` : 'Style'}>
      {style && <div className={styles.about}>
        <TakenOff ownerId={styleId} />
        <InlineEdit as="p" variant="body" multiline label="Description" value={style.description} placeholder="Describe this look" className={styles.description}
          onSave={next => window.crumbs.updateStyle(styleId, { description: next.trim() }).then(setStyle, failed)} />
        {style.colors.length > 0 && <div className={view.palette} role="group" aria-label="Main colours">
          {style.colors.map(color => <span key={color} className={view.swatch} style={{ backgroundColor: color }} />)}
        </div>}
      </div>}
      {!found.ready && <MasonrySkeleton />}
      {found.ready && found.items.length === 0 && <EmptyState className={lib.none} title="Nothing in this style" description="Select things in your library and choose Add to style."
        action={<Button variant="secondary" onClick={() => navigate(LIBRARY_HOME)}>Open library</Button>} />}
      {found.items.length > 0 && <Masonry items={found.items} viewport={viewport} label={style ? `Saved in ${style.name}` : 'Saved items'} onEndReached={found.loadMore} onRemove={bin} dragSelects />}
    </ScrollArea>
    <SelectionBar items={found.items} styleId={styleId} />
  </TileActionsContext.Provider>
}
