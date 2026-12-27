import { useState } from 'react'
import type { HexColor } from '@shared/types'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { LIBRARY_HOME, navigate } from '@/app/route'
import styles from './ItemView.module.css'

function Swatch({ color }: { color: HexColor }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  return <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setCopied(false) }}>
    <PopoverTrigger className={styles.swatch} style={{ backgroundColor: color }} aria-label={`Colour ${color}`} />
    <PopoverContent className={styles.swatchMenu} align="start">
      <button type="button" onClick={() => void navigator.clipboard.writeText(color).then(() => setCopied(true))}>
        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span><code>{color}</code>
      </button>
      <button type="button" onClick={() => navigate({ ...LIBRARY_HOME, color })}>Find this colour</button>
    </PopoverContent>
  </Popover>
}

export function Palette({ colors }: { colors: HexColor[] }) {
  return <section className={styles.block}>
    <h2>Colours</h2>
    <div className={styles.palette}>{colors.slice(0, 6).map(color => <Swatch key={color} color={color} />)}</div>
  </section>
}
