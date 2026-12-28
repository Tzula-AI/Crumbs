import { useEffect, useRef } from 'react'
import type { Item } from '@shared/types'
import { selection } from '@/app/selection'
import { isEditable, overlayOpen } from '@/ui/keys'

export function useSelectAll(loadAll: () => Promise<Item[]>) {
  const latest = useRef(loadAll)
  latest.current = loadAll
  useEffect(() => {
    let current = true
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'a') return
      if (event.defaultPrevented || isEditable(event.target) || overlayOpen() || document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      const wanted = latest.current
      void wanted().then(items => { if (current && items.length && !document.querySelector('[role="dialog"]')) selection.set(items.map(item => item.id)) })
    }
    window.addEventListener('keydown', onKey)
    return () => { current = false; window.removeEventListener('keydown', onKey) }
  }, [])
}
