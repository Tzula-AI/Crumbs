import type { UpdatesApi, UpdateStatus } from '@shared/updates'

const TOTAL = 124_000_000
const FAILED = 'Crumbs 0.1.3 could not be installed. You still have 0.1.1.'

export function makeFakeUpdates(scenario: Set<string>): UpdatesApi {
  const listeners = new Set<(status: UpdateStatus) => void>()
  let timer = 0
  let status: UpdateStatus = { currentVersion: '0.1.1', newVersion: '', state: 'idle', receivedBytes: 0, totalBytes: 0, advice: '', problem: '' }
  const change = (patch: Partial<UpdateStatus>) => {
    status = { ...status, ...patch }
    listeners.forEach(listener => listener(status))
    return status
  }
  const found = { newVersion: '0.1.3', totalBytes: TOTAL }
  if (scenario.has('update') || scenario.has('updatefails') || scenario.has('updatebyhand')) change({ ...found, state: 'available' })
  if (scenario.has('updateprogress')) change({ ...found, state: 'downloading', receivedBytes: 52_000_000 })
  if (scenario.has('updateready')) change({ ...found, state: 'ready' })
  if (scenario.has('updatenotinstalled')) change({ problem: FAILED })

  function receive() {
    const receivedBytes = Math.min(TOTAL, status.receivedBytes + 4_000_000)
    if (receivedBytes < TOTAL && !(scenario.has('updatefails') && receivedBytes > TOTAL / 2)) return change({ receivedBytes })
    clearInterval(timer)
    if (scenario.has('updatefails')) return change({ state: 'available', problem: 'The download was damaged. Try again.' })
    if (scenario.has('updatebyhand')) return change({ receivedBytes, state: 'by-hand', advice: 'Crumbs can not replace itself in this folder. Open the download, then move Crumbs to Applications.' })
    return change({ receivedBytes, state: 'ready' })
  }

  return {
    async updateStatus() { return status },
    async checkForUpdate() {
      change({ state: 'checking', problem: '' })
      setTimeout(() => change(scenario.has('updatemissing') ? { state: 'idle', problem: 'No downloads have been published yet.' } : { state: 'newest' }), 900)
      return status
    },
    async downloadUpdate() {
      timer = window.setInterval(receive, 200)
      return change({ state: 'downloading', receivedBytes: 0, problem: '' })
    },
    async cancelUpdate() {
      clearInterval(timer)
      return change({ state: 'available' })
    },
    async restartToUpdate() {
      setTimeout(() => location.reload(), 2500)
      return change({ state: 'installing' })
    },
    async showUpdate() {
      Object.assign(window, { __crumbsOpened: 'update' })
      return status
    },
    onUpdateChange(cb) { listeners.add(cb); return () => { listeners.delete(cb) } }
  }
}
