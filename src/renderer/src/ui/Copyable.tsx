import { useState } from 'react'
import { Copy01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import styles from './Copyable.module.css'

function useCopy(text: string): [boolean, () => void] {
  const [copied, setCopied] = useState(false)
  return [copied, () => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) })]
}

export function Copyable({ label, text, isLabelHidden }: { label: string; text: string; isLabelHidden?: boolean }) {
  const [copied, copy] = useCopy(text)
  return <div className={styles.copyable}>
    {!isLabelHidden && <span className={styles.copyLabel}>{label}</span>}
    <pre tabIndex={0}><code>{text}</code></pre>
    <Tooltip content={copied ? 'Copied' : 'Copy'}>
      <Button variant="ghost" size="sm" iconOnly aria-label={`Copy ${label}`} onClick={copy}>
        <Icon icon={copied ? Tick02Icon : Copy01Icon} />
      </Button>
    </Tooltip>
  </div>
}
