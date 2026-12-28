import { useCallback } from 'react'
import type { Style } from '@shared/types'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { problemText } from '@/app/actions'
import { navigate, placeRoute } from '@/app/route'

export async function itemIdsIn(style: Style): Promise<string[]> {
  const found = await window.crumbs.query({ styleId: style.id, limit: Math.max(1, style.count) })
  return found.items.map(item => item.id)
}

export function useDeleteStyle() {
  const { toast } = useToastStack()
  return useCallback(async (style: Style, leaveView: boolean) => {
    try {
      const ids = await itemIdsIn(style)
      await window.crumbs.deleteStyleKeepingItems(style.id)
      if (leaveView) navigate(placeRoute('styles'))
      toast({
        title: 'Style deleted', description: 'Its items are still in your library.',
        action: { label: 'Undo', onClick: () => void window.crumbs.createStyle(style.name, ids).then(made => window.crumbs.updateStyle(made.id, { description: style.description })) }
      })
    } catch (error) {
      toast({ type: 'error', title: 'Could not delete the style', description: problemText(error) })
    }
  }, [toast])
}
