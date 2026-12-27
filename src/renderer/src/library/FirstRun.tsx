import { useEffect, useState } from 'react'
import type { PermissionState } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { useAppData } from '@/app/data'
import { acceleratorToShortcut } from '@/app/shortcuts'
import styles from './FirstRun.module.css'

export function useScreenPermission(): [PermissionState, () => void] {
  const [state, setState] = useState<PermissionState>('unknown')
  useEffect(() => {
    const check = () => void window.magpie.screenPermission().then(setState)
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [])
  return [state, () => void window.magpie.openScreenPermissionSettings()]
}

export function FirstRun() {
  const { settings } = useAppData()
  const [permission, openPermission] = useScreenPermission()
  const denied = permission === 'denied'

  return <section className={styles.first}>
    <h1>Nothing saved yet</h1>
    {denied
      ? <p className={styles.problem} role="alert">Magpie is not allowed to record the screen. Turn it on in System Settings, then come back.</p>
      : <p>Press {settings && <Kbd keys={acceleratorToShortcut(settings.shortcutCapture, window.magpie.platform)} platform={window.magpie.platform === 'darwin' ? 'mac' : 'pc'} />} anywhere to save what is on your screen.</p>}
    {denied
      ? <Button onClick={openPermission}>Open System Settings</Button>
      : <Button onClick={() => window.magpie.capture.open()}>Capture the screen</Button>}
    <p className={styles.also}>You can also drop or paste pictures and links here.</p>
  </section>
}
