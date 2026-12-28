import { useCallback } from 'react'
import { agentNames } from '@shared/agents'
import type { AgentTarget } from '@shared/agents'
import { Copy01Icon } from '@hugeicons/core-free-icons'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { useMenu } from '@/ui/menu'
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
