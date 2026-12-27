import { useState } from 'react'
import type { DragEvent } from 'react'
import { Add01Icon, AllBookmarkIcon, Cancel01Icon, DashboardSquare01Icon, Settings01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { ITEM_DRAG_TYPE } from '@/library/Tile'
import { problemText } from './actions'
import { useAppData } from './data'
import { LIBRARY_HOME, navigate } from './route'
import type { Route } from './route'
import { selection } from './selection'
import styles from './Sidebar.module.css'

const DISMISSED = 'magpie.keyPromptDismissed'

export async function createBoardAndOpen() {
  const board = await window.magpie.createBoard('New board')
  navigate({ view: 'board', boardId: board.id, item: '' })
}

export function Sidebar({ route }: { route: Route }) {
  const { boards, settings } = useAppData()
  const { toast } = useToastStack()
  const [over, setOver] = useState('')
  const [promptHidden, setPromptHidden] = useState(() => localStorage.getItem(DISMISSED) === '1')

  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(ITEM_DRAG_TYPE)
  function onDrop(event: DragEvent, boardId: string, name: string) {
    if (!accepts(event)) return
    event.preventDefault()
    setOver('')
    const ids = JSON.parse(event.dataTransfer.getData(ITEM_DRAG_TYPE)) as string[]
    selection.clear()
    void window.magpie.addToBoard(boardId, ids).then(
      () => toast({ title: `Added to ${name}`, action: { label: 'Open board', onClick: () => navigate({ view: 'board', boardId, item: '' }) } }),
      error => toast({ type: 'error', title: 'Could not add to the board', description: problemText(error) })
    )
  }

  return <nav className={styles.side} aria-label="Magpie" inert={!!route.item}>
    <div className={styles.top} data-drag />
    <button type="button" className={styles.row} aria-current={route.view === 'library' ? 'page' : undefined} onClick={() => navigate(LIBRARY_HOME)}>
      <Icon icon={AllBookmarkIcon} />Library
    </button>
    <div className={styles.group}>
      <button type="button" className={styles.row} aria-current={route.view === 'boards' ? 'page' : undefined} onClick={() => navigate({ view: 'boards', boardId: '', item: '' })}>
        <Icon icon={DashboardSquare01Icon} />Boards
      </button>
      <Tooltip content="New board" side="right">
        <button type="button" className={styles.add} aria-label="New board" onClick={() => void createBoardAndOpen()}><Icon icon={Add01Icon} /></button>
      </Tooltip>
    </div>
    <ScrollArea className={styles.boards} fade={16}>
      {boards.map(board => <button key={board.id} type="button" className={styles.row} data-board data-over={over === board.id || undefined}
        aria-current={route.view === 'board' && route.boardId === board.id ? 'page' : undefined}
        onClick={() => navigate({ view: 'board', boardId: board.id, item: '' })}
        onDragOver={event => { if (accepts(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(board.id) } }}
        onDragLeave={() => setOver(current => current === board.id ? '' : current)}
        onDrop={event => onDrop(event, board.id, board.name)}>
        {board.covers[0] ? <img src={board.covers[0]} alt="" draggable={false} /> : <span className={styles.blank} />}
        <span className={styles.name}>{board.name}</span>
      </button>)}
    </ScrollArea>
    {settings && !settings.hasKey && !promptHidden && <div className={styles.prompt}>
      <p>Add an AI key to get titles, tags and answers.</p>
      <button type="button" className={styles.promptAction} onClick={() => navigate({ settings: true })}>Open settings</button>
      <button type="button" className={styles.promptClose} aria-label="Hide this" onClick={() => { localStorage.setItem(DISMISSED, '1'); setPromptHidden(true) }}><Icon icon={Cancel01Icon} size={14} /></button>
    </div>}
    <button type="button" className={styles.row} onClick={() => navigate({ settings: true })}><Icon icon={Settings01Icon} />Settings</button>
  </nav>
}
