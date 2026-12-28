export interface SoundsHere {
  frame: string
  playing: string[]
  sounds: string[]
  hasOther: boolean
}

export interface FoundSound {
  tabId: number
  address: string
}

export function onlySound(frames: SoundsHere[]): string {
  const playing = new Set(frames.flatMap((frame) => frame.playing))
  if (playing.size) return playing.size === 1 ? [...playing][0] : ''
  const loaded = new Set(frames.flatMap(({ sounds }) => sounds))
  return loaded.size === 1 && !frames.some(({ hasOther }) => hasOther) ? [...loaded][0] : ''
}

export async function findPlayingSound(isOffLimits: (address: string) => boolean): Promise<FoundSound | null> {
  const [tab, ...others] = await chrome.tabs.query({ audible: true })
  if (tab?.id === undefined || others.length || isOffLimits(tab.url ?? '')) return null
  const found = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: () => (globalThis as { crumbsSounds?: () => SoundsHere }).crumbsSounds?.() ?? null
  }).catch(() => [])
  const frames = found.flatMap(({ result }) => result ?? [])
  if (!frames.length || frames.some(({ frame }) => isOffLimits(frame))) return null
  const address = onlySound(frames)
  return /^https?:/.test(address) ? { tabId: tab.id, address } : null
}
