import { useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import { Add01Icon, AllBookmarkIcon, Message01Icon, DashboardSquare01Icon, Delete02Icon, Layers01Icon, Settings01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { ITEM_DRAG_TYPE } from '@/library/Tile'
import { problemText } from './actions'
import { useAppData } from './data'
import { useBoardPicker, useStylePicker } from './pickers'
import { LIBRARY_HOME, boardRoute, chatRoute, navigate, placeRoute, styleRoute } from './route'
import type { Route } from './route'
import { selection } from './selection'
import styles from './Sidebar.module.css'

export async function createBoardAndOpen() {
  const board = await window.crumbs.createBoard('New board')
  navigate(boardRoute(board.id))
}

interface Target { key: string; name: string; cover: string; current: boolean; open: Partial<Route>; add(ids: string[]): Promise<void> }

export function Sidebar({ route }: { route: Route }) {
  const { boards, styles: looks, suggestion, hasBinned } = useAppData()
  const { toast } = useToastStack()
  const [over, setOver] = useState('')

  const pickBoard = useBoardPicker()
  const pickStyle = useStylePicker()

  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(ITEM_DRAG_TYPE)
  const dropZone = (key: string, take: (ids: string[], row: Element) => void) => ({
    'data-over': over === key || undefined,
    onDragOver: (event: DragEvent) => { if (accepts(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(key) } },
    onDragLeave: () => setOver(current => current === key ? '' : current),
    onDrop: (event: DragEvent) => {
      if (!accepts(event)) return
      event.preventDefault()
      setOver('')
      take(JSON.parse(event.dataTransfer.getData(ITEM_DRAG_TYPE)) as string[], event.currentTarget)
    }
  })
  const dropped = (ids: string[]) => ids.map(id => ({ id, tags: [], boardIds: [], styleIds: [] }))
  function addTo(target: Target, ids: string[]) {
    selection.clear()
    void target.add(ids).then(
      () => toast({ title: `Added to ${target.name}`, action: { label: 'Open', onClick: () => navigate(target.open) } }),
      error => toast({ type: 'error', title: `Could not add to ${target.name}`, description: problemText(error) })
    )
  }

  const place = (current: boolean, to: Partial<Route>, label: ReactNode, zone = {}) =>
    <button type="button" className={styles.row} aria-current={current ? 'page' : undefined} onClick={() => navigate(to)} {...zone}>{label}</button>

  const target = (entry: Target) => <button key={entry.key} type="button" className={styles.row} data-board
    aria-current={entry.current ? 'page' : undefined} onClick={() => navigate(entry.open)} {...dropZone(entry.key, ids => addTo(entry, ids))}>
    {entry.cover ? <img src={entry.cover} alt="" draggable={false} /> : <span className={styles.blank} />}
    <span className={styles.name}>{entry.name}</span>
  </button>

  return <nav className={styles.side} aria-label="Crumbs" inert={!!route.item}>
    <div className={styles.top} data-drag />
    {place(route.view === 'library', LIBRARY_HOME, <><Icon icon={AllBookmarkIcon} />Library</>)}
    {place(route.view === 'chat', chatRoute(), <><Icon icon={Message01Icon} />Chat</>)}
    <ScrollArea className={styles.lists} fade={16}>
      {(looks.length > 0 || suggestion) && <div className={styles.group}>
        {place(route.view === 'styles' || route.view === 'review', placeRoute('styles'), <><Icon icon={Layers01Icon} />Styles</>, dropZone('styles', (ids, row) => pickStyle(dropped(ids), row)))}
      </div>}
      {looks.map(style => target({
        key: `style:${style.id}`, name: style.name, cover: style.covers[0] ?? '', current: route.view === 'style' && route.styleId === style.id,
        open: styleRoute(style.id), add: ids => window.crumbs.addToStyle(style.id, ids)
      }))}
      <div className={styles.group}>
        {place(route.view === 'boards', placeRoute('boards'), <><Icon icon={DashboardSquare01Icon} />Boards</>, dropZone('boards', (ids, row) => pickBoard(dropped(ids), row)))}
        <Tooltip content="New board" side="right">
          <button type="button" className={styles.add} aria-label="New board" onClick={() => void createBoardAndOpen()}><Icon icon={Add01Icon} /></button>
        </Tooltip>
      </div>
      {boards.map(board => target({
        key: `board:${board.id}`, name: board.name, cover: board.covers[0] ?? '', current: route.view === 'board' && route.boardId === board.id,
        open: boardRoute(board.id), add: ids => window.crumbs.addToBoard(board.id, ids)
      }))}
    </ScrollArea>
    {(hasBinned || route.view === 'bin') && place(route.view === 'bin', placeRoute('bin'), <><Icon icon={Delete02Icon} />Bin</>)}
    {place(false, { settings: true }, <><Icon icon={Settings01Icon} />Settings</>)}
  </nav>
}
