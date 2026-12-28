import { useEffect, useState } from 'react'
import type { Item } from '@shared/types'
import { PaintBoardIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { Button } from '@/components/arc/button/button'
import { SearchField } from '@/components/arc/search-field/search-field'
import { problemText } from '@/app/actions'
import { PRACTICE } from './practice'
import { Step } from './Step'
import type { Practice } from './usePractice'
import styles from './Tutorial.module.css'

const SHOWN = 6
const TYPING_REST_MS = 160

function useFound(text: string): { items: Item[]; problem: string } | null {
  const [found, setFound] = useState<{ text: string; items: Item[]; problem: string } | null>(null)
  useEffect(() => {
    if (!text) return
    let current = true
    const search = () => void window.crumbs.query({ text, limit: SHOWN }).then(
      result => { if (current && (result.items.length > 0 || !result.isPending)) setFound({ text, items: result.items, problem: '' }) },
      error => { if (current) setFound({ text, items: [], problem: problemText(error) }) }
    )
    const timer = setTimeout(search, TYPING_REST_MS)
    const stop = window.crumbs.onLibraryChange(search)
    return () => { current = false; clearTimeout(timer); stop() }
  }, [text])
  return text && found?.text === text ? found : null
}

export function FindStep({ practice, onNext }: { practice: Practice; onNext(): void }) {
  const [draft, setDraft] = useState('')
  const text = draft.trim()
  const found = useFound(text)
  const { saved } = practice
  const words = practice.isOurs ? PRACTICE.words : saved?.title.split(/\s+/).slice(0, 2).join(' ').toLowerCase() ?? ''

  return <Step title="Find it again" stageLabel="Search"
    actions={<>
      <Button onClick={onNext}>Next</Button>
      {words && draft !== words && <Button variant="ghost" onClick={() => setDraft(words)}>Type it for me</Button>}
      {!saved && <Button variant="ghost" loading={practice.isSaving} onClick={practice.saveForMe}>Save the practice picture</Button>}
    </>}
    stage={<div className={styles.search}>
      <SearchField label="Search" value={draft} onValueChange={setDraft} placeholder="Search" autoComplete="off" spellCheck={false} />
      <div className={styles.results} role="status">
        {!text && <p className={styles.hint}>What you find shows here.</p>}
        {found?.problem && <p className={styles.problem}>{found.problem}</p>}
        {found && !found.problem && found.items.length === 0 && <p className={styles.hint}>Nothing matches. Try fewer words.</p>}
        {found && found.items.length > 0 && <ul className={styles.found}>
          {found.items.map(item => <li key={item.id}>
            {item.thumb ? <img src={item.thumb} alt="" draggable={false} /> : <span className={styles.plainResult} />}
            <span>{item.title || item.note}</span>
          </li>)}
        </ul>}
      </div>
    </div>}>
    {words
      ? <p>Type <strong className={styles.typed}>{words}</strong> in the search field. Crumbs looks in titles, notes and tags.</p>
      : <p>Nothing from this tutorial is saved yet. Search for something you saved before, or save the practice picture first.</p>}
    <p className={styles.aside}>In the library, the <span className={styles.inlineIcon}><Icon icon={PaintBoardIcon} /></span> button next to the search field searches by colour.</p>
    {practice.problem && <p className={styles.problem} role="alert">{practice.problem}</p>}
  </Step>
}
