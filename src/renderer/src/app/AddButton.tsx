import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Add01Icon, ClipboardIcon, File01Icon, Link01Icon, NoteEditIcon } from '@hugeicons/core-free-icons'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { Kbd } from '@/components/arc/kbd/kbd'
import { Icon } from '@/components/arc/lib/icons'
import { Textarea } from '@/components/arc/textarea/textarea'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { Tooltip } from '@/components/arc/tooltip/tooltip'
import { useMenu, usePanel } from '@/ui/menu'
import { problemText } from './actions'
import { useRoute } from './route'
import { saveCopiedIn, saveFilesIn, saveIn } from './saving'
import type { Place } from './saving'
import styles from './AddButton.module.css'

const DRAFT = 'crumbs.noteDraft'

interface FormProps {
  place: Place
  onDone(): void
}

function useSave(save: () => Promise<void>, onSaved: () => void) {
  const [problem, setProblem] = useState('')
  const [isSaving, setSaving] = useState(false)
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (isSaving) return
    setSaving(true)
    try {
      await save()
      onSaved()
    } catch (error) {
      setProblem(problemText(error))
      setSaving(false)
    }
  }
  return { problem, isSaving, submit, forgetProblem: () => setProblem('') }
}

function Actions({ canSave, isSaving, onCancel, children }: { canSave: boolean; isSaving: boolean; onCancel(): void; children?: ReactNode }) {
  return <div className={styles.actions}>
    {children}
    <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
    <Button type="submit" size="sm" disabled={!canSave} loading={isSaving}>Save</Button>
  </div>
}

function NoteForm({ place, onDone }: FormProps) {
  const [text, setText] = useState(() => localStorage.getItem(DRAFT) ?? '')
  const finish = () => { localStorage.removeItem(DRAFT); onDone() }
  const { problem, isSaving, submit } = useSave(() => saveIn(place, { kind: 'text', text }), finish)
  const hasWords = !!text.trim()
  return <form className={styles.form} onSubmit={submit}>
    <Textarea label="Note" value={text} autoFocus error={problem || undefined} className={styles.words}
      onFocus={event => event.currentTarget.setSelectionRange(text.length, text.length)}
      onChange={event => { setText(event.target.value); localStorage.setItem(DRAFT, event.target.value) }}
      onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && hasWords) void submit(event) }} />
    <Actions canSave={hasWords} isSaving={isSaving} onCancel={finish}>
      <span className={styles.keys}><Kbd keys="mod+enter" platform={window.crumbs.platform === 'darwin' ? 'mac' : 'pc'} size="sm" /></span>
    </Actions>
  </form>
}

function LinkForm({ place, onDone }: FormProps) {
  const [url, setUrl] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const { problem, isSaving, submit, forgetProblem } = useSave(() => saveIn(place, { kind: 'url', url }), onDone)
  useEffect(() => {
    let isOpen = true
    void window.crumbs.copiedLink().then(link => {
      if (!isOpen || !link || field.current?.value) return
      setUrl(link)
      requestAnimationFrame(() => field.current?.select())
    }, () => {})
    return () => { isOpen = false }
  }, [])
  return <form className={styles.form} onSubmit={submit}>
    <Input ref={field} label="Link" value={url} autoFocus autoComplete="off" spellCheck={false} placeholder="https://" error={problem || undefined} className={styles.link}
      onChange={event => { setUrl(event.target.value); forgetProblem() }} />
    <Actions canSave={!!url.trim()} isSaving={isSaving} onCancel={onDone} />
  </form>
}

export function AddButton({ label, variant = 'secondary' }: { label?: string; variant?: 'primary' | 'secondary' }) {
  const { boardId, styleId } = useRoute()
  const { toast } = useToastStack()
  const showMenu = useMenu()
  const showPanel = usePanel()
  const files = useRef<HTMLInputElement>(null)
  const place = { boardId, styleId }
  const failed = (error: unknown) => toast({ type: 'error', title: problemText(error) || 'Could not save that' })

  const open = (anchor: Element) => showMenu(anchor, [
    { label: 'Write a note', icon: NoteEditIcon, onSelect: () => showPanel(anchor, close => <NoteForm place={place} onDone={close} />) },
    { label: 'Add a link', icon: Link01Icon, onSelect: () => showPanel(anchor, close => <LinkForm place={place} onDone={close} />) },
    { label: 'Add files', icon: File01Icon, onSelect: () => files.current?.click() },
    { label: 'Save what you copied', icon: ClipboardIcon, keys: 'mod+v', onSelect: () => void saveCopiedIn(place).catch(failed) }
  ])

  return <>
    {label
      ? <Button variant={variant} onClick={event => open(event.currentTarget)}><Icon icon={Add01Icon} />{label}</Button>
      : <Tooltip content="Add"><Button variant={variant} size="sm" iconOnly aria-label="Add" onClick={event => open(event.currentTarget)}><Icon icon={Add01Icon} /></Button></Tooltip>}
    <input ref={files} type="file" multiple hidden aria-label="Files to add" onChange={({ currentTarget }) => {
      const chosen = [...currentTarget.files ?? []]
      currentTarget.value = ''
      void saveFilesIn(place, chosen).catch(failed)
    }} />
  </>
}
