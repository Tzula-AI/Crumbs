import type { UpdateStatus } from '@shared/updates'
import { Button } from '@/components/arc/button/button'
import { useUpdate } from '@/updates/useUpdate'
import { sizeText } from '@/ui/format'
import styles from './SettingsDialog.module.css'

function stateText({ state, newVersion, receivedBytes, totalBytes, advice }: UpdateStatus): string {
  switch (state) {
    case 'newest': return 'This is the newest version.'
    case 'available': return `Crumbs ${newVersion} is ready to download, ${sizeText(totalBytes)}.`
    case 'downloading': return `${sizeText(receivedBytes)} of ${sizeText(totalBytes)} downloaded`
    case 'ready': return `Crumbs ${newVersion} is downloaded.`
    case 'by-hand': return advice
    case 'installing': return `Getting Crumbs ${newVersion} ready. Crumbs will close and open again.`
    default: return ''
  }
}

function UpdateAction({ status: { state } }: { status: UpdateStatus }) {
  switch (state) {
    case 'available': return <Button size="sm" onClick={() => void window.crumbs.downloadUpdate()}>Update</Button>
    case 'downloading': return <Button variant="secondary" size="sm" onClick={() => void window.crumbs.cancelUpdate()}>Cancel</Button>
    case 'by-hand': return <Button variant="secondary" size="sm" onClick={() => void window.crumbs.showUpdate()}>Show download</Button>
    case 'ready':
    case 'installing': return <Button size="sm" loading={state === 'installing'} onClick={() => void window.crumbs.restartToUpdate()}>Restart to update</Button>
    default: return <Button variant="secondary" size="sm" loading={state === 'checking'} onClick={() => void window.crumbs.checkForUpdate()}>Check for updates</Button>
  }
}

export function Updates() {
  const status = useUpdate()
  const text = status && stateText(status)
  return <section className={styles.group} data-section="updates">
    <h3>Updates</h3>
    {status && <>
      <div className={styles.row}><span>Crumbs {status.currentVersion}</span><UpdateAction status={status} /></div>
      {text && <p className={styles.plain}>{text}</p>}
      {status.problem && <p className={styles.problem} role="alert">{status.problem}</p>}
    </>}
  </section>
}
