import type { Settings } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { acceleratorToShortcut } from '@/app/shortcuts'
import { Step } from './Step'
import type { Practice } from './usePractice'
import styles from './Tutorial.module.css'

export function EndStep({ settings, practice, onDone }: { settings: Settings; practice: Practice; onDone(): void }) {
  const platform = window.crumbs.platform
  const shortcuts = [
    { keys: settings.shortcutCapture, does: 'Save what is on your screen' },
    { keys: settings.shortcutSearch, does: 'Search your library' }
  ].filter(shortcut => shortcut.keys)

  return <Step title={shortcuts.length === 2 ? 'Two shortcuts to remember' : 'That is all'} stageLabel="Shortcuts"
    actions={<>
      <Button onClick={onDone}>Open library</Button>
      {practice.isOurs && <Button variant="ghost" onClick={practice.moveToBin}>Move the practice save to the bin</Button>}
    </>}
    stage={shortcuts.length
      ? <dl className={styles.shortcuts}>
        {shortcuts.map(shortcut => <div key={shortcut.does}>
          <dt><Kbd keys={acceleratorToShortcut(shortcut.keys, platform)} platform={platform === 'darwin' ? 'mac' : 'pc'} size="lg" /></dt>
          <dd>{shortcut.does}</dd>
        </div>)}
      </dl>
      : <p className={styles.hint}>No shortcuts are set. You can record them in Settings.</p>}>
    <p>Both work from anywhere on your {platform === 'darwin' ? 'Mac' : 'computer'}, also when Crumbs is in the background.</p>
    <div className={styles.copy} role="status">
      {practice.isOurs && <p className={styles.aside}>The practice save is still in your library.</p>}
      {practice.isBinned && <p className={styles.aside}>The practice save is in the bin.</p>}
    </div>
    {practice.problem && <p className={styles.problem} role="alert">{practice.problem}</p>}
  </Step>
}
