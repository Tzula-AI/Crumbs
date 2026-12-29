import type { ScreenshotStatus } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { sizeText } from '@/ui/format'
import type { Screenshots } from './useScreenshots'
import styles from './ScreenshotDetails.module.css'

const folderName = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? ''
const count = (many: number) => `${many.toLocaleString()} screenshot${many === 1 ? '' : 's'}`

function progressText({ isBringingIn, done, total, waiting, waitingBytes, failed }: ScreenshotStatus): string {
  if (isBringingIn) return `${done.toLocaleString()} of ${count(total)}`
  if (waiting) return `${count(waiting)} already there, ${sizeText(waitingBytes)}`
  if (!done) return ''
  return failed ? `Done. ${count(failed)} could not be added.` : 'Done. They are in your library.'
}

export function ScreenshotDetails({ screenshots }: { screenshots: Screenshots }) {
  const { isOn, status, problem, lookAgain, bringIn, stop } = screenshots
  if (problem) return <p className={styles.problem} role="alert">{problem}</p>
  if (!isOn || !status) return null
  const folder = folderName(status.folder)

  if (status.state === 'refused') return <div className={styles.problem} role="alert">
    <p>Crumbs is not allowed to open the {folder} folder. {window.crumbs.platform === 'darwin' && 'Allow it in System Settings under Files and Folders, then try again.'}</p>
    <div className={styles.actions}>
      {window.crumbs.platform === 'darwin' && <Button variant="secondary" size="sm" onClick={() => void window.crumbs.openFolderPermissionSettings()}>Open System Settings</Button>}
      <Button variant={window.crumbs.platform === 'darwin' ? 'ghost' : 'secondary'} size="sm" onClick={lookAgain}>Try again</Button>
    </div>
  </div>
  if (status.state !== 'ready') return <p className={styles.plain}>{window.crumbs.platform === 'darwin' ? 'If your Mac asks, allow Crumbs to open the folder.' : 'Looking for screenshots.'}</p>

  const progress = progressText(status)
  return progress ? <div className={styles.pile}>
    <span className={styles.plain} role="status">{progress}</span>
    {status.isBringingIn
      ? <Button variant="secondary" size="sm" onClick={stop}>Stop</Button>
      : status.waiting > 0 && <Button variant="secondary" size="sm" onClick={bringIn}>Bring in the ones you have</Button>}
  </div> : null
}
