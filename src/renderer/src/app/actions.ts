import { useCallback } from 'react'
import { agentNames } from '@shared/agents'
import type { AgentTarget } from '@shared/agents'
import type { Board, Item, Style } from '@shared/types'
import { Add01Icon, Copy01Icon } from '@hugeicons/core-free-icons'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { useMenu } from '@/ui/menu'
import { useAppData } from './data'
import { boardRoute, navigate, styleRoute } from './route'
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
    void window.crumbs.moveToBin(ids).then(
      () => toast({ title: ids.length === 1 ? 'Moved to bin' : `Moved ${ids.length} to bin`, action: { label: 'Undo', onClick: () => { void window.crumbs.restoreFromBin(ids) } } }),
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
    const added = (board: Board) => toast({ title: `Added to ${board.name}`, action: { label: 'Open board', onClick: () => navigate(boardRoute(board.id)) } })
    const failed = (error: unknown) => toast({ type: 'error', title: 'Could not add to the board', description: problemText(error) })
    showMenu(anchor, [
      ...boards.map(board => {
        const inBoard = items.every(item => item.boardIds.includes(board.id))
        return {
          label: board.name,
          checked: inBoard,
          onSelect: () => {
            if (inBoard) void window.crumbs.removeFromBoard(board.id, ids).catch(failed)
            else void window.crumbs.addToBoard(board.id, ids).then(() => added(board), failed)
            selection.clear()
          }
        }
      }),
      {
        label: 'New board', icon: Add01Icon, separatorBefore: boards.length > 0,
        askName: { label: 'Board name', action: 'Create', onSubmit: name => { selection.clear(); void window.crumbs.createBoard(name, ids).then(added, failed) } }
      }
    ])
  }, [boards, showMenu, toast])
}

export function useAgentPicker() {
  const { toast } = useToastStack()
  const showMenu = useMenu()

  return useCallback(async (ids: string[], anchor: Element | { x: number; y: number }) => {
    const failed = (error: unknown) => toast({ type: 'error', title: 'Could not send that', description: problemText(error) })
    const send = (target: AgentTarget) => void window.crumbs.sendToAgent(target, ids).then(({ keptPrivate }) => {
      selection.clear()
      const left = keptPrivate ? `${keptPrivate} private ${keptPrivate === 1 ? 'save was' : 'saves were'} left out.` : undefined
      if (target === 'copy') toast({ title: 'Prompt copied', description: left ?? 'Paste it into any agent on this computer.' })
      else toast({ title: `Opening ${agentNames[target]}`, description: left })
    }, failed)
    const apps = await window.crumbs.agentApps().catch(() => [])
    showMenu(anchor, [
      ...apps.map(app => ({ label: agentNames[app], onSelect: () => send(app) })),
      { label: 'Copy prompt', icon: Copy01Icon, separatorBefore: apps.length > 0, onSelect: () => send('copy') }
    ])
  }, [showMenu, toast])
}

export function useStylePicker() {
  const { styles } = useAppData()
  const { toast } = useToastStack()
  const showMenu = useMenu()

  return useCallback((items: Pick<Item, 'id' | 'styleIds'>[], anchor: Element | { x: number; y: number }) => {
    const ids = items.map(item => item.id)
    const added = (style: Style) => toast({ title: `Added to ${style.name}`, action: { label: 'Open style', onClick: () => navigate(styleRoute(style.id)) } })
    const failed = (error: unknown) => toast({ type: 'error', title: 'Could not change the style', description: problemText(error) })
    showMenu(anchor, [
      ...styles.map(style => {
        const inStyle = items.every(item => item.styleIds.includes(style.id))
        return {
          label: style.name,
          checked: inStyle,
          onSelect: () => {
            if (inStyle) void window.crumbs.removeFromStyle(style.id, ids).catch(failed)
            else void window.crumbs.addToStyle(style.id, ids).then(() => added(style), failed)
            selection.clear()
          }
        }
      }),
      {
        label: 'New style', icon: Add01Icon, separatorBefore: styles.length > 0,
        askName: { label: 'Style name', action: 'Create', onSubmit: name => { selection.clear(); void window.crumbs.createStyle(name, ids).then(added, failed) } }
      }
    ])
  }, [styles, showMenu, toast])
}
