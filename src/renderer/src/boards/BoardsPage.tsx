import { useState } from 'react'
import type { Board } from '@shared/types'
import { MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { EmptyState } from '@/components/arc/empty-state/empty-state'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { useAppData } from '@/app/data'
import { boardRoute, navigate } from '@/app/route'
import { createBoardAndOpen } from '@/app/Sidebar'
import { useMenu } from '@/ui/menu'
import { useDeleteBoard } from './boardActions'
import styles from './BoardsPage.module.css'

function BoardCard({ board }: { board: Board }) {
  const showMenu = useMenu()
  const deleteBoard = useDeleteBoard()
  const [renaming, setRenaming] = useState(false)
  const open = () => navigate(boardRoute(board.id))
  const menu = (anchor: Element | { x: number; y: number }) => showMenu(anchor, [
    { label: 'Rename', onSelect: () => setRenaming(true) },
    { label: 'Delete board', destructive: true, onSelect: () => void deleteBoard(board.id, false) }
  ])

  return <div className={styles.card} onContextMenu={event => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }) }}>
    <button type="button" className={styles.open} aria-label={board.name} onClick={open}>
      <span className={styles.cover} data-count={Math.min(3, board.covers.length)}>
        {board.covers.slice(0, 3).map((cover, index) => <img key={index} src={cover} alt="" draggable={false} />)}
      </span>
      {!renaming && <span className={styles.name}>{board.name}</span>}
    </button>
    {renaming && <input className={styles.rename} defaultValue={board.name} aria-label="Board name" autoFocus onFocus={event => event.currentTarget.select()}
      onBlur={event => { const name = event.currentTarget.value.trim(); setRenaming(false); if (name && name !== board.name) void window.crumbs.renameBoard(board.id, name) }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = board.name; event.currentTarget.blur() } }} />}
    <button type="button" className={styles.more} aria-label={`More for ${board.name}`} onClick={event => menu(event.currentTarget)}><Icon icon={MoreHorizontalIcon} /></button>
  </div>
}

export function BoardsPage() {
  const { boards } = useAppData()
  return <>
    <header className={styles.bar} data-drag>
      <h1>Boards</h1>
      {boards.length > 0 && <Button size="sm" variant="secondary" data-glass="bar" onClick={() => void createBoardAndOpen()}>New board</Button>}
    </header>
    <ScrollArea className={styles.scroll} viewportClassName={styles.viewport} fade={0}>
      {boards.length
        ? <div className={styles.grid}>{boards.map(board => <BoardCard key={board.id} board={board} />)}</div>
        : <EmptyState className={styles.none} title="No boards yet" description="A board is a canvas where you arrange things you saved." action={<Button onClick={() => void createBoardAndOpen()}>New board</Button>} />}
    </ScrollArea>
  </>
}
