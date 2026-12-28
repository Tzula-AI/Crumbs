import { Button } from '@/components/arc/button/button'
import { ScreenshotDetails } from '@/screenshots/ScreenshotDetails'
import { useScreenshots } from '@/screenshots/useScreenshots'
import { PRACTICE } from './practice'
import { Step } from './Step'
import styles from './Tutorial.module.css'

const PILE = [0, 1, 2, 3, 4]

export function ScreenshotStep({ onNext }: { onNext(): void }) {
  const screenshots = useScreenshots()
  const { isOn, turn } = screenshots
  const isMac = window.crumbs.platform === 'darwin'

  return <Step title={isOn ? 'Your screenshots come in' : 'Add your screenshots'} stageLabel="Screenshots"
    actions={isOn
      ? <Button onClick={onNext}>Next</Button>
      : <><Button onClick={() => turn(true)}>Add my screenshots</Button><Button variant="ghost" onClick={onNext}>Not now</Button></>}
    stage={<div className={styles.pile} data-sorted={isOn || undefined} aria-hidden="true">
      {PILE.map(at => <img key={at} src={PRACTICE.src} alt="" draggable={false} />)}
    </div>}>
    <p>{isOn
      ? 'Each screenshot you take from now on lands in your library, where you can search it and group it.'
      : `Your ${isMac ? 'Mac puts screenshots on the Desktop' : 'computer puts screenshots in a folder'}. Crumbs can collect them in your library, where you can search and group them.`}</p>
    {isOn ? <ScreenshotDetails screenshots={screenshots} /> : <p className={styles.aside}>{isMac ? 'Your Mac may ask if Crumbs can open that folder. ' : ''}Crumbs opens only screenshots. You can turn this off in Settings.</p>}
  </Step>
}
