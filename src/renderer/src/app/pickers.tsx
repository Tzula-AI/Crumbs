import { useCallback, useId, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Item } from '@shared/types'
import { Add01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { SearchField } from '@/components/arc/search-field/search-field'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { usePanel } from '@/ui/menu'
import type { Anchor } from '@/ui/menu'
import { problemText } from './actions'
import { useAppData } from './data'
import { unusedName, sharedTag, without } from './grouping'
import { boardRoute, navigate, styleRoute } from './route'
import type { Route } from './route'
import { selection } from './selection'
import styles from './pickers.module.css'

type Picked = Pick<Item, 'id' | 'tags' | 'boardIds' | 'styleIds'>
type Word = 'board' | 'style'
interface Collection { id: string; name: string; covers: string[]; count: number }

interface Kind {
  word: Word
  holds(item: Picked, id: string): boolean
  add(id: string, ids: string[]): Promise<void>
  remove(id: string, ids: string[]): Promise<void>
  create(name: string, ids: string[]): Promise<Collection>
  route(id: string): Partial<Route>
}

const kinds: Record<Word, Kind> = {
  board: {
    word: 'board', holds: (item, id) => item.boardIds.includes(id), route: boardRoute,
    add: (id, ids) => window.crumbs.addToBoard(id, ids), remove: (id, ids) => window.crumbs.removeFromBoard(id, ids), create: (name, ids) => window.crumbs.createBoard(name, ids)
  },
  style: {
    word: 'style', holds: (item, id) => item.styleIds.includes(id), route: styleRoute,
    add: (id, ids) => window.crumbs.addToStyle(id, ids), remove: (id, ids) => window.crumbs.removeFromStyle(id, ids), create: (name, ids) => window.crumbs.createStyle(name, ids)
  }
}

const things = (count: number) => (count === 1 ? '1 thing' : `${count} things`)

function CollectionPicker({ kind, items, close }: { kind: Kind; items: Picked[]; close(): void }) {
  const { word } = kind
  const id = useId()
  const data = useAppData()
  const { toast } = useToastStack()
  const all: Collection[] = word === 'board' ? data.boards : data.styles
  const [words, setWords] = useState('')
  const [at, setAt] = useState(0)
  const [name, setName] = useState<string | null>(() => all.length ? null : suggestedName())
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const typed = words.trim()
  const found = all.filter(({ name: known }) => known.toLowerCase().includes(typed.toLowerCase()))

  function suggestedName() {
    return unusedName(sharedTag(items) || `Untitled ${word}`, all.map(({ name: known }) => known))
  }

  async function change(work: () => Promise<void>) {
    if (isBusy) return
    setBusy(true)
    try {
      await work()
      selection.clear()
      close()
    } catch (error) {
      setProblem(problemText(error))
      setBusy(false)
    }
  }

  const openIt = (made: Collection) => ({ label: `Open ${word}`, onClick: () => navigate(kind.route(made.id)) })
  const create = (wanted: string) => void change(async () => {
    const made = await kind.create(wanted, items.map(item => item.id))
    toast({ title: `Made ${made.name} with ${things(items.length)}`, action: openIt(made) })
  })
  const choose = (chosen: Collection) => void change(async () => {
    const missing = without(items, item => kind.holds(item, chosen.id))
    const ids = (missing.length ? missing : items).map(item => item.id)
    if (missing.length) {
      await kind.add(chosen.id, ids)
      toast({ title: `Added ${things(ids.length)} to ${chosen.name}`, action: openIt(chosen) })
    } else {
      await kind.remove(chosen.id, ids)
      toast({ title: `Removed ${things(ids.length)} from ${chosen.name}`, action: { label: 'Undo', onClick: () => void kind.add(chosen.id, ids) } })
    }
  })
  const startNew = () => { if (typed) create(typed); else setName(suggestedName()) }

  function onKey(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (found[at]) choose(found[at]); else startNew()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), found.length)
      setAt(next)
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' })
    }
  }

  const alert = problem && <p className={styles.problem} role="alert">{problem}</p>
  if (name !== null) {
    return <form className={styles.naming} onSubmit={event => { event.preventDefault(); if (name.trim()) create(name.trim()) }}>
      <Input label={`Name the new ${word}`} value={name} autoFocus autoComplete="off" maxLength={100} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} />
      <div className={styles.foot}>
        <span>{things(items.length)} will be in it</span>
        <Button type="submit" size="sm" loading={isBusy} disabled={!name.trim()}>Create</Button>
      </div>
      {alert}
    </form>
  }

  const row = (index: number) => ({
    id: `${id}-${index}`, role: 'option', className: styles.row, 'data-highlighted': index === at || undefined,
    onPointerMove: () => { if (index !== at) setAt(index) }
  })
  return <div className={styles.picker}>
    <div className={styles.search}>
      <SearchField label={`Find a ${word}`} placeholder={`Find or name a ${word}`} value={words} autoFocus autoComplete="off" spellCheck={false} role="combobox" aria-expanded aria-controls={`${id}-list`}
        aria-activedescendant={`${id}-${at}`} onValueChange={next => { setWords(next); setAt(0); setProblem('') }} onKeyDown={onKey} />
    </div>
    <div id={`${id}-list`} className={styles.list} role="listbox" aria-label={word === 'board' ? 'Boards' : 'Styles'}>
      {found.map((known, index) => {
        const inside = items.length - without(items, item => kind.holds(item, known.id)).length
        const isInside = inside === items.length
        return <div key={known.id} {...row(index)} aria-selected={isInside} onClick={() => choose(known)}>
          {known.covers[0] ? <img src={known.covers[0]} alt="" draggable={false} /> : <span className={styles.blank} />}
          <span className={styles.name}>{known.name}</span>
          {isInside ? <Icon icon={Tick02Icon} size={16} /> : <span className={styles.count}>{inside ? `${inside} of ${items.length}` : known.count}</span>}
        </div>
      })}
      <div {...row(found.length)} aria-selected={false} onClick={startNew}>
        <span className={styles.blank}><Icon icon={Add01Icon} size={16} /></span>
        <span className={styles.name}>{typed ? `New ${word} “${typed}”` : `New ${word}`}</span>
      </div>
    </div>
    {alert}
  </div>
}

function usePicker(word: Word) {
  const showPanel = usePanel()
  return useCallback((items: Picked[], anchor: Anchor) => {
    if (items.length) showPanel(anchor, close => <CollectionPicker kind={kinds[word]} items={items} close={close} />)
  }, [showPanel, word])
}

export const useBoardPicker = () => usePicker('board')
export const useStylePicker = () => usePicker('style')
