import type { AskPage } from './files'

export interface VideoFile {
  address: string
  size: number
}

export function videoFilesNear(attribute: string, tag: string): { files: VideoFile[]; poster: string } | null {
  const MOST_LOOKED_AT = 6000
  const HIGHEST_OWNER = 40
  const FURTHER_OWNERS = 8
  const DEEPEST = 7
  const media = document.querySelector<HTMLVideoElement>(`[${attribute}="${tag}"]`)
  if (!media) return null
  const isFile = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\/[^\s"]+\.(mp4|m4v|webm|mov)(\?[^\s"]*)?$/i.test(value)
  const numberIn = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  const sizeOf = (entry: Record<string, unknown>, address: string) => {
    const named = /(\d{3,4})x(\d{3,4})/.exec(address)
    const area = numberIn(entry.width) * numberIn(entry.height) || (named ? Number(named[1]) * Number(named[2]) : 0)
    return area * 1000 + (numberIn(entry.bitrate) || numberIn(entry.bit_rate) || numberIn(entry.bandwidth)) / 1000
  }

  const filesIn = (start: unknown): VideoFile[] => {
    const files: VideoFile[] = []
    const seen = new Set<object>()
    let waiting: unknown[] = [start]
    for (let depth = 0; depth < DEEPEST && waiting.length; depth++) {
      const next: unknown[] = []
      for (const value of waiting) {
        if (typeof value !== 'object' || value === null || value instanceof Node || value instanceof Window || seen.has(value) || seen.size > MOST_LOOKED_AT) continue
        seen.add(value)
        for (const key of Object.keys(value)) {
          if (key.startsWith('_') || key === 'children' || key === 'ref' || key === 'store') continue
          const inner = Object.getOwnPropertyDescriptor(value, key)?.value as unknown
          if (isFile(inner)) files.push({ address: inner, size: sizeOf(value as Record<string, unknown>, inner) })
          else if (typeof inner === 'object' && inner !== null) next.push(inner)
        }
      }
      waiting = next
    }
    return files
  }

  const { poster } = media
  for (let element: Element | null = media; element; element = element.parentElement) {
    const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'))
    if (!key) continue
    let owner = (element as unknown as Record<string, { memoizedProps?: unknown; return?: unknown } | undefined>)[key]
    const isNamed = /\/\d{12,}\//.test(poster)
    let files: VideoFile[] = []
    for (let height = 0, last = HIGHEST_OWNER; owner && height < last; height++, owner = owner.return as typeof owner) {
      const more = filesIn(owner.memoizedProps)
      if (more.length && !files.length) last = isNamed ? height + FURTHER_OWNERS : height
      files = [...files, ...more]
    }
    return files.length ? { files, poster } : null
  }
  return null
}

export function bestVideo({ files, poster }: { files: VideoFile[]; poster: string }): string {
  const mediaId = /\/(\d{12,})\//.exec(poster)?.[1]
  const isOnlyOne = new Set(files.map(({ address }) => address)).size === 1
  const own = mediaId ? files.filter(({ address }) => address.includes(`/${mediaId}/`)) : isOnlyOne ? files : []
  return own.reduce((best, file) => (file.size > best.size ? file : best), { address: '', size: -1 }).address
}

const TAG = 'data-crumbs-looking'
const LONGEST_LOOK_MS = 800

export function originalOf(tabId: number, frameId: number, id: string, ask: AskPage): Promise<string> {
  const tooLate = new Promise<string>((give) => setTimeout(give, LONGEST_LOOK_MS, ''))
  return Promise.race([lookFor(tabId, frameId, id, ask), tooLate])
}

async function lookFor(tabId: number, frameId: number, id: string, ask: AskPage): Promise<string> {
  const tag = crypto.randomUUID()
  try {
    await ask('media-tag', { id, attribute: TAG, tag })
    const [found] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', func: videoFilesNear, args: [TAG, tag] })
    return found?.result ? bestVideo(found.result) : ''
  } catch {
    return ''
  } finally {
    await ask('media-untag', { id, attribute: TAG }).catch(() => {})
  }
}
