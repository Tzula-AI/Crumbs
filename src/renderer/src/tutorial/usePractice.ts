import { useCallback, useEffect, useRef, useState } from 'react'
import type { Item } from '@shared/types'
import { problemText } from '@/app/actions'
import { PRACTICE, looksLikePractice, practiceBytes } from './practice'

export interface Practice {
  saved: Item | null
  isOurs: boolean
  isBinned: boolean
  isSaving: boolean
  problem: string
  saveForMe(): void
  moveToBin(): void
}

const name = (id: string) => window.crumbs.update(id, { title: PRACTICE.title, tags: PRACTICE.tags })

export function usePractice(isWatching: boolean): Practice {
  const [saved, setSaved] = useState<Item | null>(null)
  const [ours, setOurs] = useState<string[]>([])
  const [isBinned, setIsBinned] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const since = useRef(Date.now())
  const isSavingForMe = useRef(false)
  const named = useRef(new Set<string>())
  const savedId = saved?.id ?? ''
  const failed = (error: unknown) => setProblem(problemText(error))

  const keep = useCallback((item: Item) => {
    named.current.add(item.id)
    setOurs(ids => ids.includes(item.id) ? ids : [...ids, item.id])
    setSaved(item)
    setIsBinned(false)
    setProblem('')
  }, [])

  useEffect(() => {
    if (!savedId && !isWatching) return
    let current = true
    let isLooking = false
    let changedMeanwhile = false
    const lookOnce = async () => {
      if (savedId) {
        const item = await window.crumbs.get(savedId)
        if (!current) return
        if (!item || item.binnedAt) setSaved(null)
        else if (!named.current.has(item.id) && looksLikePractice(item)) keep(await name(item.id))
        else setSaved(item)
        return
      }
      if (isSavingForMe.current) return
      const newest = (await window.crumbs.query({ limit: 1 })).items[0]
      if (!current || !newest || newest.createdAt < since.current) return
      if (looksLikePractice(newest)) keep(await name(newest.id))
      else setSaved(newest)
    }
    const look = async () => {
      if (isLooking) return void (changedMeanwhile = true)
      isLooking = true
      do {
        changedMeanwhile = false
        await lookOnce().catch(failed)
      } while (changedMeanwhile && current)
      isLooking = false
    }
    void look()
    const stop = window.crumbs.onLibraryChange(() => void look())
    return () => { current = false; stop() }
  }, [savedId, isWatching, keep])

  const saveForMe = useCallback(() => {
    if (isSavingForMe.current) return
    isSavingForMe.current = true
    setIsSaving(true)
    void practiceBytes()
      .then(bytes => window.crumbs.save({ kind: 'image', bytes, title: PRACTICE.title }))
      .then(item => name(item.id))
      .then(keep, failed)
      .finally(() => { isSavingForMe.current = false; setIsSaving(false) })
  }, [keep])

  const moveToBin = useCallback(() => {
    void window.crumbs.moveToBin(ours).then(() => {
      setOurs([])
      setSaved(null)
      setIsBinned(true)
    }, failed)
  }, [ours])

  return { saved, isOurs: !!saved && ours.includes(saved.id), isBinned, isSaving, problem, saveForMe, moveToBin }
}
