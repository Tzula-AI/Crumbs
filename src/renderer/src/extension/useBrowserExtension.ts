import { useEffect, useState } from 'react'
import type { BrowserFound, ExtensionKind, ExtensionStatus } from '@shared/types'
import { problemText } from '@/app/actions'

export interface ExtensionSetup {
  status: ExtensionStatus | null
  problem: string
  connectedTo: string
  cannotSeePagesIn: string
  goesAwayIn: string
  turn(isOn: boolean): void
  showFolder(kind: ExtensionKind): void
}

const joined = (names: string[]) => new Intl.ListFormat('en').format(names)
export const isConnected = ({ connected }: ExtensionStatus, { name }: BrowserFound) => connected.some(({ browser }) => browser.toLowerCase().includes(name.toLowerCase()))

export function useBrowserExtension(): ExtensionSetup {
  const [status, setStatus] = useState<ExtensionStatus | null>(null)
  const [problem, setProblem] = useState('')
  const failed = (error: unknown) => setProblem(problemText(error))

  useEffect(() => {
    void window.crumbs.extensionStatus().then(setStatus)
    return window.crumbs.onExtensionChange(setStatus)
  }, [])

  const connected = status?.isOn ? status.connected : []
  return {
    status, problem,
    connectedTo: joined(connected.map(entry => entry.browser)),
    cannotSeePagesIn: joined(connected.filter(entry => !entry.canReadPages).map(entry => entry.browser)),
    goesAwayIn: status?.isOn ? joined(status.browsersFound.filter(browser => !browser.isLasting && isConnected(status, browser)).map(({ name }) => name)) : '',
    turn: isOn => void window.crumbs.setExtensionOn(isOn).then(next => { setStatus(next); setProblem('') }, failed),
    showFolder: kind => void window.crumbs.showExtensionFolder(kind).catch(failed)
  }
}
