import type { Settings, SettingsPatch } from '@shared/types'
import { Switch } from '@/components/arc/switch/switch'
import { ScreenshotDetails } from '@/screenshots/ScreenshotDetails'
import { useScreenshots } from '@/screenshots/useScreenshots'
import styles from './SettingsDialog.module.css'

export function Screenshots({ settings, save }: { settings: Settings; save(patch: SettingsPatch): void }) {
  const screenshots = useScreenshots()
  const { isOn, status, turn } = screenshots
  const bin = window.crumbs.platform === 'win32' ? 'Recycle Bin' : 'Trash'
  return <section className={styles.group}>
    <h3>Screenshots</h3>
    <Switch label="Add my screenshots to Crumbs" checked={isOn} onCheckedChange={turn} />
    <p className={styles.plain}>{isOn && status?.folder
      ? 'Crumbs opens only the screenshots in this folder. A connected AI service reads them like everything else you save.'
      : `Screenshots you take with ${window.crumbs.platform === 'darwin' ? '⇧⌘3, ⇧⌘4 or ⇧⌘5' : 'your computer’s own keys'} go into your library by themselves.`}</p>
    {isOn && status?.folder && <p className={styles.path}>{status.folder}</p>}
    <ScreenshotDetails screenshots={screenshots} />
    {isOn && <>
      <Switch label={`Then move the file to the ${bin}`} checked={settings.trashesScreenshots} onCheckedChange={trashesScreenshots => save({ trashesScreenshots })} />
      <p className={styles.plain}>Crumbs keeps its own copy. The file stays in the {bin} until you empty it.</p>
    </>}
  </section>
}
