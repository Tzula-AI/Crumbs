import { useState } from 'react'
import { ArrowLeft01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { useAppData } from '@/app/data'
import { useBrowserExtension } from '@/extension/useBrowserExtension'
import { EndStep } from './EndStep'
import { ExtensionStep } from './ExtensionStep'
import { FindStep } from './FindStep'
import { MoreStep } from './MoreStep'
import { SaveStep } from './SaveStep'
import { ScreenshotStep } from './ScreenshotStep'
import { UseStep } from './UseStep'
import { usePractice } from './usePractice'
import frame from '@/setup/Setup.module.css'
import styles from './Tutorial.module.css'

const STEPS = ['save', 'find', 'screenshots', 'extension', 'more', 'use', 'end'] as const

export function Tutorial({ onDone, onBack }: { onDone(): void; onBack?(): void }) {
  const { settings } = useAppData()
  const [at, setAt] = useState(0)
  const extension = useBrowserExtension()
  const hasExtension = extension.status?.isSupported !== false
  const steps = STEPS.filter(name => hasExtension || name !== 'extension')
  const step = steps[at]
  const practice = usePractice(step === 'save')
  const next = () => setAt(at + 1)
  const back = at > 0 ? () => setAt(at - 1) : onBack
  if (!settings) return null

  return <section className={frame.frame} aria-label="Tutorial">
    <header className={frame.top} data-drag>
      {back && <Button variant="ghost" size="sm" onClick={back}><Icon icon={ArrowLeft01Icon} />Back</Button>}
      {step !== 'end' && <Button variant="ghost" size="sm" className={styles.skip} onClick={onDone}>Skip tutorial</Button>}
    </header>
    {step === 'save' && <SaveStep settings={settings} practice={practice} onNext={next} />}
    {step === 'find' && <FindStep practice={practice} onNext={next} />}
    {step === 'screenshots' && <ScreenshotStep onNext={next} />}
    {step === 'extension' && <ExtensionStep extension={extension} onNext={next} />}
    {step === 'more' && <MoreStep shortcutCopied={settings.shortcutCopied} hasExtension={hasExtension} onNext={next} />}
    {step === 'use' && <UseStep onNext={next} />}
    {step === 'end' && <EndStep settings={settings} practice={practice} onDone={onDone} />}
    <div className={frame.progress} aria-hidden="true">{steps.map(name => <span key={name} data-on={name === step || undefined} />)}</div>
    <p className="sr-only" role="status">Step {at + 1} of {steps.length}</p>
  </section>
}
