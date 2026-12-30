import { useEffect, useMemo, useState } from 'react'
import type { Query } from '@shared/types'
import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { useAppData, useItems } from '@/app/data'
import { selection, useSelectedCount } from '@/app/selection'
import page from '@/boards/BoardsPage.module.css'
import lib from '@/library/Library.module.css'
import { Masonry, MasonrySkeleton } from '@/library/Masonry'
import bar from '@/library/SelectionBar.module.css'
import { TileActionsContext } from '@/library/Tile'
import type { TileActions } from '@/library/Tile'
import { useSelectAll } from '@/library/useSelectAll'
import { Confirm } from '@/ui/Confirm'
import styles from './BinPage.module.css'

const IN_BIN: Query = { isInBin: true }
const PICKING: TileActions = { mode: 'select', open() {}, menu() {}, addToBoard() {}, retry() {} }

export function BinPage() {
  const { toast } = useToastStack()
  const found = useItems(IN_BIN)
  const count = useSelectedCount()
  const { settings } = useAppData()
  const alsoTrashed = settings?.addsScreenshots ? ` Screenshots also leave your screenshot folder and go to the ${window.crumbs.platform === 'win32' ? 'Recycle Bin' : 'Trash'}.` : ''
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const [asking, setAsking] = useState<'empty' | 'chosen' | null>(null)
  const ids = useMemo(() => found.items.map(item => item.id), [found.items])

  useSelectAll(found.loadAll)
  useEffect(() => () => selection.clear(), [])
  useEffect(() => { selection.keepOnly(ids) }, [ids])
  useEffect(() => {
    if (!count) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) selection.clear() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [count])

  const failed = (title: string) => (error: unknown) => toast({ type: 'error', title, description: problemText(error) })

  function restore() {
    const chosen = selection.ids()
    selection.clear()
    void window.crumbs.restoreFromBin(chosen).then(() => toast({ title: 'Restored to your library' }), failed('Could not restore that'))
  }

  function remove() {
    if (asking === 'empty') return void window.crumbs.emptyBin().then(() => selection.clear(), failed('Could not empty the bin'))
    const chosen = selection.ids()
    selection.clear()
    void window.crumbs.deleteForever(chosen).catch(failed('Could not delete that'))
  }

  return <TileActionsContext.Provider value={PICKING}>
    <header className={page.bar} data-drag>
      <h1>Bin</h1>
      <Button variant="secondary" size="sm" disabled={!found.items.length} onClick={() => setAsking('empty')}>Empty bin</Button>
    </header>
    <ScrollArea className={lib.scroll} viewportClassName={lib.viewport} viewportRef={setViewport} fade={0} label="Bin">
      {!found.ready && <MasonrySkeleton />}
      {found.ready && found.items.length === 0 && <EmptyState className={lib.none} title="The bin is empty" description="Things you move to the bin stay here for 30 days." />}
      {found.items.length > 0 && <>
        <p className={styles.note}>Things here are deleted after 30 days.</p>
        <Masonry items={found.items} viewport={viewport} label="Bin" onEndReached={found.loadMore} dragSelects />
      </>}
    </ScrollArea>
    {count > 0 && <div className={bar.bar} role="toolbar" aria-label="Selected items">
      <span className={bar.count}>{count} selected</span>
      <Button variant="secondary" size="sm" onClick={restore}>Restore</Button>
      <Button variant="ghost" size="sm" onClick={() => setAsking('chosen')}>Delete forever</Button>
      <Button variant="ghost" size="sm" iconOnly aria-label="Clear selection" onClick={() => selection.clear()}><Icon icon={Cancel01Icon} /></Button>
    </div>}
    <Confirm open={asking !== null} onClose={() => setAsking(null)} onConfirm={remove}
      title={asking === 'chosen' ? 'Delete forever?' : 'Empty the bin?'}
      warning={`${asking === 'chosen' ? 'What you selected' : 'Everything in the bin'} is deleted from Crumbs. This cannot be undone.${alsoTrashed}`}
      action={asking === 'chosen' ? 'Delete forever' : 'Empty bin'} />
  </TileActionsContext.Provider>
}
