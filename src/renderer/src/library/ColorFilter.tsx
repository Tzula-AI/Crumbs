import { useState } from 'react'
import type { HexColor } from '@shared/types'
import { Add01Icon, PaintBoardIcon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useAppData } from '@/app/data'
import styles from './ColorFilter.module.css'

export function isLight(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  return (value >> 16 & 255) * 0.299 + (value >> 8 & 255) * 0.587 + (value & 255) * 0.114 > 150
}

export function ColorFilter({ value, onChange }: { value: HexColor | ''; onChange(next: HexColor | ''): void }) {
  const { palette } = useAppData()
  const [open, setOpenNow] = useState(false)
  const [quietTip, setQuietTip] = useState(false)
  const setOpen = (next: boolean) => { setOpenNow(next); setQuietTip(true) }
  const custom = value && !palette.includes(value) ? value : ''

  return <Popover open={open} onOpenChange={setOpen}>
    <Tooltip content={value ? 'Change colour' : 'Search by colour'} hidden={quietTip}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" iconOnly data-glass="bar" aria-label={value ? `Colour ${value}` : 'Search by colour'} onPointerLeave={() => setQuietTip(false)} onBlur={() => setQuietTip(false)}>
          {value ? <span className={styles.current} style={{ backgroundColor: value }} /> : <Icon icon={PaintBoardIcon} />}
        </Button>
      </PopoverTrigger>
    </Tooltip>
    <PopoverContent align="end" className={styles.panel}>
      <div className={styles.swatches} role="group" aria-label="Colours in your library">
        {palette.map(color => <button key={color} type="button" className={styles.swatch} style={{ backgroundColor: color }} data-light={isLight(color) || undefined}
          aria-label={color} aria-pressed={value === color} onClick={() => { onChange(value === color ? '' : color); setOpen(false) }}>
          {value === color && <Icon icon={Tick02Icon} size={14} />}
        </button>)}
        <label className={styles.swatch} data-custom style={custom ? { backgroundColor: custom } : undefined} data-light={custom ? isLight(custom) || undefined : undefined}>
          <span className="sr-only">Pick another colour</span>
          <input type="color" value={value || '#888888'} onChange={event => onChange(event.target.value as HexColor)} />
          <Icon icon={custom ? Tick02Icon : Add01Icon} size={14} />
        </label>
      </div>
      {value && <Button variant="ghost" size="sm" onClick={() => { onChange(''); setOpen(false) }}>Clear colour</Button>}
    </PopoverContent>
  </Popover>
}
