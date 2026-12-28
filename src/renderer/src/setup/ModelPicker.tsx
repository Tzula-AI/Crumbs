import { useId, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { ArrowDown01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { SearchField } from '@/components/arc/search-field/search-field'
import arc from '@/components/arc/select/select.module.css'
import styles from './ModelPicker.module.css'

const ROW_HEIGHT = 35

interface ModelPickerProps {
  label: string
  models: string[]
  value: string
  none?: string
  disabled?: boolean
  onChoose(model: string): void
}

function matching(models: string[], words: string): string[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean)
  return models.filter(model => wanted.every(word => model.toLowerCase().includes(word)))
}

export function ModelPicker({ label, models, value, none, disabled, onChoose }: ModelPickerProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [words, setWords] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const typed = words.trim()
  const found = matching(models, typed)
  const isNew = !!typed && !/\s/.test(typed) && !models.includes(typed)
  const choices = [
    ...(none && !typed ? [{ model: '', text: none }] : []),
    ...found.map(model => ({ model, text: model })),
    ...(isNew ? [{ model: typed, text: `Use “${typed}”` }] : [])
  ]

  function change(next: boolean) {
    setOpen(next)
    if (!next) return
    setWords('')
    setAt(Math.max(0, (none ? ['', ...models] : models).indexOf(value)))
  }

  function choose(model: string) {
    setOpen(false)
    if (model !== value) onChoose(model)
  }

  function move(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (choices[at]) choose(choices[at].model)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), choices.length - 1)
      setAt(next)
      list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    }
  }

  return <div className={arc.field}>
    <label htmlFor={id}>{label}</label>
    <Popover open={open} onOpenChange={change} modal>
      <PopoverTrigger id={id} type="button" className={arc.trigger} disabled={disabled} data-disabled={disabled || undefined}>
        <span className={arc.valueText}><span data-placeholder={value ? undefined : ''}>{value || none || 'Choose a model'}</span></span>
        <span className={arc.chevron}><Icon icon={ArrowDown01Icon} size={16} /></span>
      </PopoverTrigger>
      <PopoverContent className={styles.panel} sideOffset={4} aria-label={label} onOpenAutoFocus={() => requestAnimationFrame(() => list.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'center' }))}>
        <div className={styles.search}>
          <SearchField label="Search models" placeholder="Search models" value={words} autoFocus autoComplete="off" spellCheck={false} role="combobox" aria-expanded aria-controls={`${id}-list`}
            aria-activedescendant={choices[at] && `${id}-${at}`} onValueChange={next => { setWords(next); setAt(0); list.current?.scrollTo(0, 0) }} onKeyDown={move} />
        </div>
        <div ref={list} id={`${id}-list`} className={styles.list} role="listbox" aria-label={label} style={{ '--all-rows': `${(models.length + (none ? 1 : 0)) * ROW_HEIGHT}px` } as CSSProperties}>
          {choices.map(({ model, text }, index) => {
            const chosen = model === value
            return <div key={text} id={`${id}-${index}`} role="option" aria-selected={chosen} className={styles.model} data-chosen={chosen || undefined} data-highlighted={index === at || undefined}
              onPointerMove={() => { if (index !== at) setAt(index) }} onClick={() => choose(model)}>
              <span className={styles.name}>{text}</span>
              {chosen && <Icon icon={Tick02Icon} size={16} />}
            </div>
          })}
          {!choices.length && <p className={styles.nothing}>No model matches.</p>}
        </div>
      </PopoverContent>
    </Popover>
  </div>
}
