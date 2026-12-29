import type { ReactNode } from 'react'
import { File01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Kbd } from '@/components/arc/kbd/kbd'
import { CrumbsMark } from '@/capture/mark'
import { acceleratorToShortcut } from '@/app/shortcuts'
import { PRACTICE } from './practice'
import { Step } from './Step'
import styles from './Tutorial.module.css'

const BARS = [0.3, 0.55, 0.8, 0.45, 0.95, 0.6, 0.35, 0.7, 0.5, 0.85, 0.4, 0.65, 0.3, 0.75]

const SCROLLING = 'Scrolling page'

const WAYS: { name: string; letter?: string; demo: ReactNode }[] = [
  { name: 'Video', letter: 'V', demo: <span className={styles.clip}><img src={PRACTICE.src} alt="" draggable={false} /><span className={styles.played} /></span> },
  { name: 'Sound', letter: 'A', demo: <span className={styles.bars}>{BARS.map((level, index) => <span key={index} style={{ height: `${level * 100}%`, animationDelay: `${index * -140}ms` }} />)}</span> },
  { name: 'Colour', letter: 'C', demo: <span className={styles.swatches}>{PRACTICE.colors.slice(0, 4).map(color => <span key={color} style={{ backgroundColor: color }} />)}<span className={styles.loupe} /></span> },
  { name: 'Text', letter: 'T', demo: <span className={styles.lines}><span /><span /><span /><span className={styles.marked} /></span> },
  { name: SCROLLING, letter: 'S', demo: <span className={styles.window}><span className={styles.page}><span /><img src={PRACTICE.src} alt="" draggable={false} /><span /><span /><span /></span></span> },
  { name: 'Files', demo: <span className={styles.drop}><span className={styles.file}><Icon icon={File01Icon} size={20} /></span><span className={styles.orb}><CrumbsMark size={14} /></span></span> }
]

export function MoreStep({ shortcutCopied, hasExtension, onNext }: { shortcutCopied: string; hasExtension: boolean; onNext(): void }) {
  const { platform } = window.crumbs
  return <Step title="The overlay saves more" stageLabel="Other things to save"
    actions={<Button onClick={onNext}>Next</Button>}
    stage={<ul className={styles.ways}>
      {WAYS.filter(way => hasExtension || way.name !== SCROLLING).map(way => <li key={way.name}>
        <span className={styles.demo} aria-hidden="true">{way.demo}</span>
        <span className={styles.way}>{way.name}{way.letter && <Kbd keys={way.letter} size="sm" />}</span>
      </li>)}
    </ul>}>
    <p>Press a letter in the overlay to save a video, a sound, a colour or text. Drop files on the floating button or in the window.</p>
    {shortcutCopied && <p>Copied something in another app? <Kbd keys={acceleratorToShortcut(shortcutCopied, platform)} platform={platform === 'darwin' ? 'mac' : 'pc'} size="sm" /> saves it.</p>}
    {hasExtension && <p className={styles.aside}>The scrolling page needs the browser extension.</p>}
  </Step>
}
