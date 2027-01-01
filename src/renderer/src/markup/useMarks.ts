import { useCallback, useEffect, useRef, useState } from 'react'
import { hiddenAreas, type Mark, type Markup } from '@shared/marks'
import { problemText } from '@/app/actions'
import { holdUnsaved } from '@/app/unsaved'
import { useToastStack } from '@/components/arc/toast-stack/toast-stack'
import { change, isSame, redo, startHistory, undo, worthKeeping, type History } from './history'

interface MarksOptions {
  id: string
  page: number
  opened: Markup
  draw(marks: readonly Mark[]): Promise<Uint8Array>
  onHidden(): void
}

export function useMarks({ id, page, opened, draw, onHidden }: MarksOptions) {
  const { toast } = useToastStack()
  const [history, setHistory] = useState(() => startHistory(opened.marks))
  const [saved, setSaved] = useState({ marks: opened.marks, revision: opened.revision })
  const [isSaving, setSaving] = useState(false)
  const latest = useRef({ history, saved, wasDeleted: false })
  const saving = useRef<Promise<void> | null>(null)

  const apply = useCallback((step: (history: History) => History) => {
    latest.current.history = step(latest.current.history)
    setHistory(latest.current.history)
  }, [])
  const isUnsavedNow = useCallback(() => !isSame(worthKeeping(latest.current.history.marks), latest.current.saved.marks), [])

  const write = useCallback(async () => {
    const marks = worthKeeping(latest.current.history.marks)
    const picture = marks.length ? await draw(marks) : null
    const { revision } = latest.current.saved
    const result = await window.crumbs.saveMarkup(id, page, { revision, marks, picture })
    latest.current.saved = { marks, revision: result?.revision ?? revision }
    latest.current.wasDeleted = !result
    setSaved(latest.current.saved)
    if (!result?.hasChangedHidden || !hiddenAreas(marks).length) return
    onHidden()
    await window.crumbs.replaceCopied(id, page).catch(error => toast({ type: 'error', title: 'Your last copy still shows the hidden part', description: problemText(error) }))
  }, [draw, id, onHidden, page, toast])

  const save = useCallback((): Promise<void> => {
    if (saving.current) return saving.current
    if (!isUnsavedNow()) return Promise.resolve()
    setSaving(true)
    saving.current = write().catch(error => {
      toast({ type: 'error', title: 'Could not save your marks', description: problemText(error) })
      throw error
    }).finally(() => {
      saving.current = null
      setSaving(false)
    })
    return saving.current
  }, [isUnsavedNow, toast, write])

  const isUnsaved = !isSame(worthKeeping(history.marks), saved.marks)
  useEffect(() => holdUnsaved(save), [save])
  useEffect(() => {
    window.crumbs.setMarksUnsaved(isUnsaved)
    return () => window.crumbs.setMarksUnsaved(false)
  }, [isUnsaved])
  useEffect(() => {
    const saveFirst = (event: Event) => {
      if (!isUnsavedNow()) return
      event.preventDefault()
      void save().then(() => location.reload(), () => undefined)
    }
    window.addEventListener('beforeunload', saveFirst)
    return () => window.removeEventListener('beforeunload', saveFirst)
  }, [isUnsavedNow, save])

  return {
    marks: history.marks,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    change: useCallback((step: (marks: Mark[]) => Mark[], joins?: string) => apply(before => change(before, step(before.marks), joins)), [apply]),
    undo: useCallback(() => apply(undo), [apply]),
    redo: useCallback(() => apply(redo), [apply]),
    wasDeleted: useCallback(() => latest.current.wasDeleted, []),
    hasSaved: saved.revision > opened.revision,
    isUnsavedNow, isSaving, save
  }
}
