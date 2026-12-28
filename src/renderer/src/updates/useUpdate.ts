import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/updates'

export function useUpdate(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    void window.crumbs.updateStatus().then(first => setStatus(newer => newer ?? first))
    return window.crumbs.onUpdateChange(setStatus)
  }, [])
  return status
}
