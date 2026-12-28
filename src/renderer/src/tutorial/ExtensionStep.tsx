import { Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Switch } from '@/components/arc/switch/switch'
import { CrumbsMark } from '@/capture/mark'
import { Copyable, SafariSteps, useCopy } from '@/settings/Connections'
import type { ExtensionSetup } from '@/settings/Connections'
import { PRACTICE } from './practice'
import { Step } from './Step'
import styles from './Tutorial.module.css'

const EXTENSIONS_PAGE = 'chrome://extensions'

function BrowserDrawing({ isAsking }: { isAsking: boolean }) {
  return <div className={styles.browser} aria-hidden="true">
    <div className={styles.toolbar}>
      <span className={styles.address} />
      <span className={styles.toolbarButton} data-asking={isAsking || undefined}><CrumbsMark size={14} /></span>
    </div>
    <div className={styles.webPage}><img src={PRACTICE.src} alt="" draggable={false} /><span /><span /><span /></div>
  </div>
}

function BrowserSteps({ folder, onShowFolder }: { folder: string; onShowFolder(): void }) {
  const [copied, copy] = useCopy(EXTENSIONS_PAGE)
  return <ol className={styles.browserSteps}>
    <li>
      <p>Open <code>{EXTENSIONS_PAGE}</code> in your browser.</p>
      <div className={styles.stepRow}>
        <span className={styles.drawnAddress} aria-hidden="true">{EXTENSIONS_PAGE}</span>
        <Button variant="secondary" size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy address'}</Button>
      </div>
    </li>
    <li>
      <p>Turn on Developer mode, at the top of that page.</p>
      <div className={styles.drawnSwitch} aria-hidden="true" inert>Developer mode<Switch checked tabIndex={-1} /></div>
    </li>
    <li>
      <p>Press <span className={styles.drawnButton}>Load unpacked</span> and choose the Crumbs folder.</p>
      <Copyable label="Folder" text={folder} />
      <div><Button variant="secondary" size="sm" onClick={onShowFolder}>Show folder</Button></div>
    </li>
  </ol>
}

export function ExtensionStep({ extension, onNext }: { extension: ExtensionSetup; onNext(): void }) {
  const { status, problem, connectedTo, cannotSeePagesIn } = extension
  const isDone = !!connectedTo && !cannotSeePagesIn
  const isWaiting = !!status?.isOn && !connectedTo
  const hasOnlySafari = !!status?.safariFolder && status.browsersFound.every(name => name === 'Safari')
  const hasNoBrowser = !!status && !status.isOn && status.browsersFound.length === 0

  return <Step title={isDone ? 'Crumbs is in your browser' : 'Add Crumbs to your browser'} stageLabel="Browser extension"
    actions={<>
      {status && !status.isOn && !hasNoBrowser && <Button onClick={() => extension.turn(true)}>Turn on the extension</Button>}
      {isDone || hasNoBrowser ? <Button onClick={onNext}>Next</Button> : <Button variant="ghost" onClick={onNext}>Not now</Button>}
    </>}
    stage={isDone
      ? <div className={styles.finished} key="done"><span className={styles.tick}><Icon icon={Tick02Icon} size={20} /></span><p>Connected to {connectedTo}</p></div>
      : isWaiting
        ? hasOnlySafari ? <div className={styles.safari}><SafariSteps folder={status.safariFolder} /></div> : <BrowserSteps folder={status.folder} onShowFolder={extension.showFolder} />
        : <BrowserDrawing isAsking={!!cannotSeePagesIn} />}>
    {!isDone && <p>The extension saves pictures in their full size and videos on X as the original file, not a screenshot. It also saves whole scrolling pages.</p>}
    <div className={styles.copy} role="status">
      {isDone && <p>Pictures and X videos you save in {connectedTo} are now kept as the original files.</p>}
      {isWaiting && <p className={styles.aside}>Waiting for your browser. This step finishes by itself once the extension is loaded.</p>}
      {cannotSeePagesIn && <p>Connected to {connectedTo}. Crumbs cannot see pages in {cannotSeePagesIn} yet. Press the Crumbs button in the browser toolbar and allow it.</p>}
      {hasNoBrowser && <p>Crumbs found none of these browsers on this computer. You can add the extension later in Settings.</p>}
    </div>
    {!isDone && !isWaiting && !cannotSeePagesIn && <p className={styles.aside}>It works in Chrome, Edge, Brave, Vivaldi and Chromium. In Safari it also works, but Safari removes it when you quit Safari, and after 24 hours. The steps for Safari are in Settings. Firefox is not supported.</p>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
  </Step>
}
