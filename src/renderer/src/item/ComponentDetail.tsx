import { useState } from 'react'
import type { ReactNode } from 'react'
import type { ComponentDetails } from '@shared/types'
import { Copy01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import styles from './ItemView.module.css'

export function ComponentDetail({ component, colours }: { component: ComponentDetails; colours: ReactNode }) {
  const [copied, setCopied] = useState(false)
  return <>
    {component.fonts.length > 0 && <section className={styles.block}>
      <h2>Fonts</h2>
      <ul className={styles.facts}>{component.fonts.map((font, index) => <li key={index}>{font.family} {font.weight}, {font.sizePx}px</li>)}</ul>
    </section>}
    {colours}
    {component.spacing.length > 0 && <section className={styles.block}>
      <h2>Spacing</h2>
      <dl className={styles.measures}>{component.spacing.map(entry => <div key={entry.label}><dt>{entry.label}</dt><dd>{entry.value}</dd></div>)}</dl>
    </section>}
    {component.css && <section className={styles.block}>
      <h2>CSS</h2>
      <pre className={styles.code} tabIndex={0}><code>{component.css}</code></pre>
      <div><Button variant="secondary" size="sm" onClick={() => void navigator.clipboard.writeText(component.css).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) })}>
        <Icon icon={copied ? Tick02Icon : Copy01Icon} />{copied ? 'Copied' : 'Copy CSS'}
      </Button></div>
    </section>}
  </>
}
