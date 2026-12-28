import { useEffect, useRef } from 'react'
import type { UpdateStatus } from '@shared/updates'
import { useToastStack, type ToastOptions } from '@/components/arc/toast-stack/toast-stack'
import { sizeText } from '@/ui/format'
import { useUpdate } from './useUpdate'

const ID = 'update'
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
  const { toast, update, dismiss } = useToastStack()
  const shown = useRef('')

  useEffect(() => {
    if (!status) return
    const { state, newVersion, problem } = status
    if (state === 'checking') return
    const notice = noticeFor(status)
    const stage = notice ? `${state} ${newVersion} ${problem}` : ''
    if (!notice) dismiss(ID)
    else if (stage === shown.current) update(ID, { ...notice, duration: Infinity })
    else if (state === 'available' && !problem && wasOfferedToday(newVersion)) dismiss(ID)
    else toast({ id: ID, ...notice, duration: Infinity })
    shown.current = stage
  }, [status, toast, update, dismiss])

  return null
}
