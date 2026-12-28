import { useEffect, useRef } from 'react'
import type { UpdateStatus } from '@shared/updates'
import { useToastStack, type ToastOptions } from '@/components/arc/toast-stack/toast-stack'
import { sizeText } from '@/ui/format'
import { useRoute } from '@/app/route'
import { useUpdate } from './useUpdate'

const OFFERED = 'crumbs.updateOffered'
const STEP_PERCENT = 10

function noticeFor({ state, newVersion, currentVersion, advice, problem, receivedBytes, totalBytes }: UpdateStatus): Omit<ToastOptions, 'id'> | null {
  const update = { label: problem ? 'Try again' : 'Update', onClick: () => void window.crumbs.downloadUpdate() }
  if (problem) return { type: 'error', title: problem, action: state === 'available' ? update : undefined }
  switch (state) {
    case 'available': return { type: 'info', title: `Crumbs ${newVersion} is ready to download`, description: `${sizeText(totalBytes)}. You have ${currentVersion}.`, action: update }
    case 'downloading': {
      const percent = Math.floor(receivedBytes / totalBytes * 100 / STEP_PERCENT) * STEP_PERCENT
      return { type: 'loading', title: `Downloading Crumbs ${newVersion}`, description: `${percent}% of ${sizeText(totalBytes)}`, action: { label: 'Cancel', onClick: () => void window.crumbs.cancelUpdate() } }
    }
    case 'ready': return { type: 'success', title: `Crumbs ${newVersion} is downloaded`, description: undefined, action: { label: 'Restart to update', onClick: () => void window.crumbs.restartToUpdate() } }
    case 'by-hand': return { type: 'success', title: `Crumbs ${newVersion} is downloaded`, description: advice, action: { label: 'Show download', onClick: () => void window.crumbs.showUpdate() } }
    case 'installing': return { type: 'loading', title: `Getting Crumbs ${newVersion} ready`, description: 'Crumbs will close and open again.', action: undefined }
    default: return null
  }
}

function wasOfferedToday(version: string): boolean {
  const offer = `${version} ${new Date().toDateString()}`
  if (localStorage.getItem(OFFERED) === offer) return true
  localStorage.setItem(OFFERED, offer)
  return false
}

export function UpdateNotice() {
  const status = useUpdate()
  const { settings: isInSettings } = useRoute()
  const { toast, update, dismiss } = useToastStack()
  const shown = useRef({ stage: '', count: 0 })

  useEffect(() => {
    if (!status) return
    const { state, newVersion, problem } = status
    if (state === 'checking') return
    const notice = isInSettings ? null : noticeFor(status)
    const stage = notice ? `${state} ${newVersion} ${problem}` : ''
    const { current } = shown
    if (stage === current.stage) {
      if (notice) update(`update-${current.count}`, { ...notice, duration: Infinity })
      return
    }
    dismiss(`update-${current.count}`)
    shown.current = { stage, count: current.count + 1 }
    if (!notice || (state === 'available' && !problem && wasOfferedToday(newVersion))) return
    toast({ id: `update-${shown.current.count}`, ...notice, duration: Infinity })
  }, [status, isInSettings, toast, update, dismiss])

  return null
}
