import type { Settings } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { acceleratorToShortcut } from '@/app/shortcuts'
import { usePermission } from './permission'
import { PRACTICE } from './practice'
import { Step } from './Step'
import type { Practice } from './usePractice'
import styles from './Tutorial.module.css'

function HowToOpen({ settings }: { settings: Settings }) {
  const platform = window.crumbs.platform
  const keys = settings.shortcutCapture && <Kbd keys={acceleratorToShortcut(settings.shortcutCapture, platform)} platform={platform === 'darwin' ? 'mac' : 'pc'} />
  if (keys) return <p className={styles.keys}>Press {keys}{settings.showButton && ' or click the floating button'}, then click the picture.</p>
  return <p>{settings.showButton ? 'Click the floating button' : 'Open the overlay'}, then click the picture.</p>
}

export function SaveStep({ settings, practice, onNext }: { settings: Settings; practice: Practice; onNext(): void }) {
  const permission = usePermission()
  const { saved } = practice
  const mac = window.crumbs.platform === 'darwin'
  const blocked = permission === 'denied' || permission === 'unknown'
  const canOnlyOpenHere = !settings.shortcutCapture && !settings.showButton

  return <Step title={saved ? 'Saved' : 'Save this picture'} stageLabel={saved ? 'What you saved' : 'Practice picture'}
    actions={<>
      <Button onClick={onNext}>Next</Button>
      {!saved && blocked && <Button variant="secondary" onClick={() => void window.crumbs.openScreenPermissionSettings()}>Open System Settings</Button>}
      {!saved && canOnlyOpenHere && !blocked && <Button variant="secondary" onClick={() => window.crumbs.capture.open()}>Open the overlay</Button>}
      {!saved && <Button variant="ghost" loading={practice.isSaving} onClick={practice.saveForMe}>Save it for me</Button>}
    </>}
    stage={saved
      ? <figure className={styles.saved} key="saved">
        {(saved.thumb || saved.image) && <img src={saved.thumb || saved.image} alt="" draggable={false} />}
        <figcaption>
          <span className={styles.savedTitle}>{saved.title}</span>
          {saved.note && <span className={styles.savedNote}>{saved.note}</span>}
        </figcaption>
      </figure>
      : <img className={styles.practice} key="practice" data-practice src={PRACTICE.src} width={PRACTICE.width} height={PRACTICE.height} alt={PRACTICE.describes} draggable={false} />}>
    <div className={styles.copy} role="status">
      {saved
        ? <>
          <p>{practice.isOurs ? `It is in your library, named “${saved.title}” for this tutorial.` : `“${saved.title}” is in your library.`}</p>
          <p className={styles.aside}>With AI connected, Crumbs writes the title and tags of each save.</p>
        </>
        : blocked
          ? <p>Crumbs is not allowed to record the screen yet, so it cannot capture this picture. Allow it in System Settings, or let Crumbs save the picture for you.</p>
          : <>
            <HowToOpen settings={settings} />
            <p className={styles.aside}>A note field appears after the click. Type a note, or press {mac ? 'Return' : 'Enter'} to leave it empty.</p>
          </>}
    </div>
    {practice.problem && <p className={styles.problem} role="alert">{practice.problem}</p>}
  </Step>
}
