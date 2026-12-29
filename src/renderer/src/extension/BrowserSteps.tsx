import { useState } from 'react'
import type { ReactNode } from 'react'
import type { BrowserFound } from '@shared/types'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { Copyable } from '@/ui/Copyable'
import { isConnected, type ExtensionSetup } from './useBrowserExtension'
import styles from './BrowserSteps.module.css'

const ANY_BROWSER: BrowserFound = { name: 'your browser', kind: 'chromium', address: 'chrome://extensions', isLasting: true, isClosedOff: false }

const Pressed = ({ children }: { children: string }) => <span className={styles.pressed}>{children}</span>

interface StepWords {
  words: ReactNode
  shows?: 'address' | 'path'
}

function stepsFor({ name, kind, isLasting }: BrowserFound): StepWords[] {
  if (kind === 'safari') return [
    { words: <>In Safari, open Settings, then Advanced, and turn on Show features for web developers.</> },
    { words: <>Open Developer in the same window and press <Pressed>Add Temporary Extension</Pressed>. Safari may ask for your password.</> },
    { words: <>Press <Kbd keys="mod+shift+g" platform="mac" size="sm" />, paste this folder, press <Kbd keys="enter" platform="mac" size="sm" />, then press <Pressed>Select</Pressed>.</>, shows: 'path' },
    { words: <>Open Extensions in the same window, choose Crumbs and press <Pressed>Always Allow on Every Website</Pressed>.</> }
  ]
  const open: StepWords = { words: <>Open this address in {name}.</>, shows: 'address' }
  if (kind === 'chromium') return [open, { words: <>Turn on Developer mode.</> }, { words: <>Press <Pressed>Load unpacked</Pressed> and choose this folder.</>, shows: 'path' }]
  if (isLasting) return [open, { words: <>Press the gear, then <Pressed>Install Add-on From File</Pressed>, and choose this file.</>, shows: 'path' }]
  return [open, { words: <>Press <Pressed>Load Temporary Add-on</Pressed> and choose this file.</>, shows: 'path' }]
}

export function BrowserSteps({ extension: { status, showFolder } }: { extension: ExtensionSetup }) {
  const [chosen, setChosen] = useState('')
  if (!status) return null
  const { browsersFound, paths } = status
  const browser = browsersFound.find(({ name }) => name === chosen) ?? browsersFound.find(found => !found.isClosedOff && !isConnected(status, found)) ?? browsersFound[0] ?? ANY_BROWSER
  const { name, kind, address, isLasting, isClosedOff } = browser
  const isFile = kind === 'firefox'

  return <div className={styles.browsers}>
    {browsersFound.length > 1 && <SegmentedControl label="Browser" options={browsersFound.map(found => ({ value: found.name, label: found.name }))} value={name} onValueChange={setChosen} />}
    {isClosedOff
      ? <p className={styles.note}>This {name} came from Flatpak or Snap, which keeps it from reaching Crumbs. Install {name} from its own website to use the extension.</p>
      : <ol className={styles.steps} key={name}>
        {stepsFor(browser).map(({ words, shows }, index) => <li key={index}>
          <p>{words}</p>
          {shows === 'address' && <Copyable label="Address" text={address} isLabelHidden />}
          {shows === 'path' && <>
            <Copyable label={isFile ? 'File' : 'Folder'} text={paths[kind]} isLabelHidden />
            <Button variant="secondary" size="sm" onClick={() => showFolder(kind)}>{isFile ? 'Show file' : 'Show folder'}</Button>
          </>}
        </li>)}
      </ol>}
    {!isClosedOff && !isLasting && <p className={styles.note}>{kind === 'safari' ? 'Safari removes the extension when you quit Safari, and after 24 hours. Repeat steps 2 to 4 to add it again.' : `${name} removes the extension when it closes. Add it again after each restart.`}</p>}
  </div>
}
