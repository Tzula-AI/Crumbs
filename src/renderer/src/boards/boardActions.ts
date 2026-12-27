import { useCallback } from 'react'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { navigate } from '@/app/route'

export function useDeleteBoard() {
  const { toast } = useToastStack()
  return useCallback(async (boardId: string, leaveView: boolean) => {
    try {
      const detail = await window.magpie.board(boardId)
      await window.magpie.deleteBoardKeepingItems(boardId)
      if (leaveView) navigate({ view: 'boards', boardId: '', item: '' })
      toast({
        title: 'Board deleted', description: 'Its items are still in your library.',
        action: detail ? {
          label: 'Undo',
          onClick: () => void window.magpie.createBoard(detail.name, detail.items.map(item => item.id)).then(board => window.magpie.setPlacements(board.id, detail.placements))
        } : undefined
      })
    } catch (error) {
      toast({ type: 'error', title: 'Could not delete the board', description: problemText(error) })
    }
  }, [toast])
}
