import { useEffect, useState } from 'react'
import type { PermissionState } from '@shared/types'

export function usePermission(): PermissionState | null {
  const [state, setState] = useState<PermissionState | null>(null)
  useEffect(() => {
    const check = () => void window.crumbs.screenPermission().then(setState)
    check()
    const timer = setInterval(check, 1500)
    window.addEventListener('focus', check)
    return () => { clearInterval(timer); window.removeEventListener('focus', check) }
  }, [])
  return state
}
