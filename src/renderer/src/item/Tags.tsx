import { useState } from 'react'
import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/arc/lib/icons'
import { LIBRARY_HOME, navigate } from '@/app/route'
import styles from './ItemView.module.css'

export function Tags({ tags, onChange }: { tags: string[]; onChange(next: string[]): void }) {
  const [draft, setDraft] = useState('')

  function add() {
    const tag = draft.trim().toLowerCase()
    setDraft('')
    if (tag && !tags.includes(tag)) onChange([...tags, tag])
  }

  return <section className={styles.block}>
    <h2 id="item-tags">Tags</h2>
    <div className={styles.tags} role="group" aria-labelledby="item-tags">
      {tags.map(tag => <span key={tag} className={styles.tag}>
        <button type="button" title={`Search for ${tag}`} onClick={() => navigate({ ...LIBRARY_HOME, tag })}>{tag}</button>
        <button type="button" className={styles.tagRemove} aria-label={`Remove ${tag}`} onClick={() => onChange(tags.filter(other => other !== tag))}><Icon icon={Cancel01Icon} size={14} /></button>
      </span>)}
      <input className={styles.tagInput} value={draft} placeholder="Add tag" aria-label="Add tag" size={8}
        onChange={event => setDraft(event.target.value)} onBlur={add}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); add() }
          if (event.key === 'Backspace' && !draft && tags.length) onChange(tags.slice(0, -1))
        }} />
    </div>
  </section>
}
