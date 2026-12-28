import { useState } from 'react'
import type { ReactNode } from 'react'
import type { BrowserFound } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { Copyable } from '@/ui/Copyable'
import { isConnected, type ExtensionSetup } from './useBrowserExtension'
import styles from './BrowserSteps.module.css'

const ANY_BROWSER: BrowserFound = { name: 'your browser', kind: 'chromium', address: 'chrome://extensions', isLasting: true, isClosedOff: false }

const Pressed = ({ children }: { children: string }) => <span className={styles.pressed}>{children}</span>

function stepsAfterOpening({ kind, isLasting }: BrowserFound): ReactNode[] {
  if (kind === 'chromium') return [<>Turn on Developer mode.</>, <>Press <Pressed>Load unpacked</Pressed> and choose this folder.</>]
  if (isLasting) return [<>Press the gear, then <Pressed>Install Add-on From File</Pressed>, and choose this file.</>]
  return [<>Press <Pressed>Load Temporary Add-on</Pressed> and choose this file.</>]
}

export function BrowserSteps({ extension: { status, showFolder } }: { extension: ExtensionSetup }) {
  const [chosen, setChosen] = useState('')
  if (!status) return null
  const { browsersFound, paths } = status
  const browser = browsersFound.find(({ name }) => name === chosen) ?? browsersFound.find(found => !found.isClosedOff && !isConnected(status, found)) ?? browsersFound[0] ?? ANY_BROWSER
  const { name, kind, address, isLasting, isClosedOff } = browser
  const steps = stepsAfterOpening(browser)
  const isFile = kind === 'firefox'

  return <div className={styles.browsers}>
    {browsersFound.length > 1 && <SegmentedControl label="Browser" options={browsersFound.map(found => ({ value: found.name, label: found.name }))} value={name} onValueChange={setChosen} />}
    {isClosedOff
      ? <p className={styles.note}>This {name} came from Flatpak or Snap, which keeps it from reaching Crumbs. Install {name} from its own website to use the extension.</p>
      : <ol className={styles.steps} key={name}>
        <li>
          <p>Open this address in {name}.</p>
          <Copyable label="Address" text={address} isLabelHidden />
        </li>
        {steps.map((words, index) => <li key={index}>
          <p>{words}</p>
          {index === steps.length - 1 && <>
            <Copyable label={isFile ? 'File' : 'Folder'} text={paths[kind]} isLabelHidden />
            <Button variant="secondary" size="sm" onClick={() => showFolder(kind)}>{isFile ? 'Show file' : 'Show folder'}</Button>
          </>}
        </li>)}
      </ol>}
    {!isClosedOff && !isLasting && <p className={styles.note}>{name} removes the extension when it closes. Add it again after each restart.</p>}
  </div>
}
