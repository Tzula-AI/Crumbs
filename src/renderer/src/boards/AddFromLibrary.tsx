import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type { Item, Query } from '@shared/types'
import { Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { ScrollArea } from '@/components/arc/scroll-area/scroll-area'
import { SearchField } from '@/components/arc/search-field/search-field'
import { useItems } from '@/app/data'
import view from '@/item/ItemView.module.css'
import { Waveform } from '@/ui/Waveform'
import styles from './AddFromLibrary.module.css'

function Choices({ text, chosen, onToggle }: { text: string; chosen: ReadonlySet<string>; onToggle(item: Item): void }) {
  const query = useMemo<Query>(() => ({ text: text.trim() || undefined }), [text])
  const found = useItems(query)
  if (found.ready && !found.items.length) return <p className={styles.none}>Nothing matches.</p>
  return <div className={view.similar}>
    {found.items.slice(0, 60).map(item => <button key={item.id} type="button" className={styles.choice} aria-label={item.title || 'Untitled'} aria-pressed={chosen.has(item.id)} onClick={() => onToggle(item)}>
      {item.thumb ? <img src={item.thumb} alt="" loading="lazy" draggable={false} style={{ backgroundColor: item.colorsByDominance[0] }} />
        : item.type === 'sound' ? <Waveform bars={item.waveform} className={view.miniWave} /> : <span>{item.note || item.title}</span>}
      {chosen.has(item.id) && <span className={styles.tick}><Icon icon={Tick02Icon} size={14} /></span>}
    </button>)}
  </div>
}

export function AddFromLibrary({ chosen, onToggle, trigger, align = 'end' }: { chosen: ReadonlySet<string>; onToggle(item: Item): void; trigger?: ReactElement; align?: 'start' | 'end' }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>{trigger ?? <Button variant="secondary" size="sm">Add from library</Button>}</PopoverTrigger>
    <PopoverContent align={align} className={styles.adder}>
      <SearchField label="Search your library" value={text} onValueChange={setText} placeholder="Search your library" autoFocus />
      <ScrollArea maxHeight={388} fade={16}>{open && <Choices text={text} chosen={chosen} onToggle={onToggle} />}</ScrollArea>
    </PopoverContent>
  </Popover>
}
