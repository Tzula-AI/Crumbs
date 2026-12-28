import { Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { CrumbsMark } from '@/capture/mark'
import { BrowserSteps } from '@/extension/BrowserSteps'
import type { ExtensionSetup } from '@/extension/useBrowserExtension'
import { PRACTICE } from './practice'
import { Step } from './Step'
import styles from './Tutorial.module.css'

function BrowserDrawing({ isAsking }: { isAsking: boolean }) {
  return <div className={styles.browser} aria-hidden="true">
    <div className={styles.toolbar}>
      <span className={styles.address} />
      <span className={styles.toolbarButton} data-asking={isAsking || undefined}><CrumbsMark size={14} /></span>
    </div>
    <div className={styles.webPage}><img src={PRACTICE.src} alt="" draggable={false} /><span /><span /><span /></div>
  </div>
}

export function ExtensionStep({ extension, onNext }: { extension: ExtensionSetup; onNext(): void }) {
  const { status, problem, connectedTo, cannotSeePagesIn, goesAwayIn } = extension
  const isDone = !!connectedTo && !cannotSeePagesIn
  const isWaiting = !!status?.isOn && !connectedTo
  const hasNoBrowser = !!status && !status.isOn && status.browsersFound.every(({ isClosedOff }) => isClosedOff)

  return <Step title={isDone ? 'Crumbs is in your browser' : 'Add Crumbs to your browser'} stageLabel="Browser extension"
    actions={<>
      {status && !status.isOn && !hasNoBrowser && <Button onClick={() => extension.turn(true)}>Turn on the extension</Button>}
      {isDone || hasNoBrowser ? <Button onClick={onNext}>Next</Button> : <Button variant="ghost" onClick={onNext}>Not now</Button>}
    </>}
    stage={isDone
      ? <div className={styles.finished} key="done"><span className={styles.tick}><Icon icon={Tick02Icon} size={20} /></span><p>Connected to {connectedTo}</p></div>
      : isWaiting
        ? <div className={styles.browserSteps}><BrowserSteps extension={extension} /></div>
        : <BrowserDrawing isAsking={!!cannotSeePagesIn} />}>
    {!isDone && <p>The extension saves pictures in their full size and videos on X as the original file, not a screenshot. It also saves whole scrolling pages.</p>}
    <div className={styles.copy} role="status">
      {isDone && <p>Pictures and X videos you save in {connectedTo} are now kept as the original files.{goesAwayIn && ` ${goesAwayIn} removes the extension when it closes. Settings shows the steps again.`}</p>}
      {isWaiting && <p className={styles.aside}>Waiting for your browser. This step finishes by itself once the extension is loaded.</p>}
      {cannotSeePagesIn && <p>Connected to {connectedTo}. Crumbs cannot see pages in {cannotSeePagesIn} yet. Press the Crumbs button in the browser toolbar and allow it.</p>}
      {hasNoBrowser && <p>Crumbs found no browser it can work with on this computer. You can add the extension later in Settings.</p>}
    </div>
    {!isDone && !isWaiting && !cannotSeePagesIn && <p className={styles.aside}>It works in Chrome, Firefox, Edge, Brave, Arc, Opera and browsers built on them. Safari is not supported.</p>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
  </Step>
}
