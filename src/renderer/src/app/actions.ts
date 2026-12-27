import { useCallback } from 'react'
import type { Board, Item } from '@shared/types'
import { Add01Icon } from '@hugeicons/core-free-icons'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { useMenu } from '@/ui/menu'
import { useAppData } from './data'
import { navigate } from './route'
import { selection } from './selection'

export function problemText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function useBin() {
  const { toast } = useToastStack()
  return useCallback((ids: string[]) => {
    if (!ids.length) return
    selection.clear()
    void window.magpie.moveToBin(ids).then(
      () => toast({ title: ids.length === 1 ? 'Moved to bin' : `Moved ${ids.length} to bin`, action: { label: 'Undo', onClick: () => { void window.magpie.restoreFromBin(ids) } } }),
      error => toast({ type: 'error', title: 'Could not move that to the bin', description: problemText(error) })
    )
  }, [toast])
}

export function useBoardPicker() {
  const { boards } = useAppData()
  const { toast } = useToastStack()
  const showMenu = useMenu()

  return useCallback((items: Pick<Item, 'id' | 'boardIds'>[], anchor: Element | { x: number; y: number }) => {
    const ids = items.map(item => item.id)
    const added = (board: Board) => toast({ title: `Added to ${board.name}`, action: { label: 'Open board', onClick: () => navigate({ view: 'board', boardId: board.id, item: '' }) } })
    const failed = (error: unknown) => toast({ type: 'error', title: 'Could not add to the board', description: problemText(error) })
    showMenu(anchor, [
      ...boards.map(board => {
        const inBoard = items.every(item => item.boardIds.includes(board.id))
        return {
          label: board.name,
          checked: inBoard,
          onSelect: () => {
            if (inBoard) void window.magpie.removeFromBoard(board.id, ids).catch(failed)
            else void window.magpie.addToBoard(board.id, ids).then(() => added(board), failed)
            selection.clear()
          }
        }
      }),
      {
        label: 'New board', icon: Add01Icon, separatorBefore: boards.length > 0,
        onSelect: () => { void window.magpie.createBoard('New board', ids).then(added, failed); selection.clear() }
      }
    ])
  }, [boards, showMenu, toast])
}
