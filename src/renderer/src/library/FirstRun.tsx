import { useEffect, useState } from 'react'
import type { PermissionState } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { AddButton } from '@/app/AddButton'
import { useAppData } from '@/app/data'
import { acceleratorToShortcut } from '@/app/shortcuts'
import { navigate } from '@/app/route'
import styles from './FirstRun.module.css'

export function useScreenPermission(): [PermissionState, () => void] {
  const [state, setState] = useState<PermissionState>('unknown')
  useEffect(() => {
    const check = () => void window.crumbs.screenPermission().then(setState)
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [])
  return [state, () => void window.crumbs.openScreenPermissionSettings()]
}

export function FirstRun() {
  const { settings } = useAppData()
  const [permission, openPermission] = useScreenPermission()
  const denied = permission === 'denied'

  return <section className={styles.first}>
    <h1>Nothing saved yet</h1>
    {denied
      ? <p className={styles.problem} role="alert">Crumbs is not allowed to record the screen. Turn it on in System Settings, then come back.</p>
      : <p>Press {settings && <Kbd keys={acceleratorToShortcut(settings.shortcutCapture, window.crumbs.platform)} platform={window.crumbs.platform === 'darwin' ? 'mac' : 'pc'} />} anywhere to save what is on your screen.</p>}
    <div className={styles.actions}>{denied
      ? <Button onClick={openPermission}>Open System Settings</Button>
      : <Button onClick={() => window.crumbs.capture.open()}>Capture the screen</Button>}
      <AddButton label="Add something" />
    </div>
    <p className={styles.also}>You can also drop or paste anything here.</p>
    <Button variant="ghost" size="sm" onClick={() => navigate({ tutorial: true })}>Show the tutorial</Button>
  </section>
}
