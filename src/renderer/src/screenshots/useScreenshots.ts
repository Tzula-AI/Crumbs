import { useCallback, useEffect, useState } from 'react'
import type { ScreenshotStatus } from '@shared/types'
import { problemText } from '@/app/actions'
import { useAppData } from '@/app/data'

const BUSY_EVERY_MS = 400
const QUIET_EVERY_MS = 2000

export interface Screenshots {
  isOn: boolean
  status: ScreenshotStatus | null
  problem: string
  turn(isOn: boolean): void
  lookAgain(): void
  bringIn(): void
  stop(): void
}

export function useScreenshots(): Screenshots {
  const { settings, saveSettings } = useAppData()
  const [status, setStatus] = useState<ScreenshotStatus | null>(null)
  const [problem, setProblem] = useState('')
  const isOn = settings?.addsScreenshots ?? false
  const isBusy = status?.state === 'looking' || !!status?.isBringingIn
  const load = useCallback(() => void window.crumbs.screenshotStatus().then(setStatus), [])

  useEffect(() => {
    if (!isOn) return setStatus(null)
    load()
    const timer = setInterval(load, isBusy ? BUSY_EVERY_MS : QUIET_EVERY_MS)
    return () => clearInterval(timer)
  }, [isOn, isBusy, load])

  const run = (work: Promise<unknown>) => void work.then(() => { setProblem(''); load() }, error => setProblem(problemText(error)))
  return {
    isOn, status, problem,
    turn: next => run(saveSettings({ addsScreenshots: next })),
    lookAgain: () => run(window.crumbs.lookForScreenshots()),
    bringIn: () => run(window.crumbs.bringInScreenshots()),
    stop: () => run(window.crumbs.stopBringingInScreenshots())
  }
}
