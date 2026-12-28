import type { AskPage } from './files'

export interface VideoFile {
  address: string
  size: number
}

export interface PageData {
  files: VideoFile[]
  poster: string
  near: string[]
  mentioned: string[]
  family: string[]
}

export function readPageData(attribute: string, tag: string): PageData | null {
  const MOST_LOOKED_AT = 6000
  const HIGHEST_OWNER = 40
  const FURTHER_OWNERS = 8
  const DEEPEST = 7
  const DEEPEST_JSON = 14
  const LONGEST_SCRIPT = 3_000_000
  const NEAREST = 5
  const selector = `[${attribute}="${tag}"]`
  let media = document.querySelector(selector)
  while (media?.shadowRoot?.querySelector(selector)) media = media.shadowRoot.querySelector(selector)
  if (!(media instanceof HTMLMediaElement)) return null
  const isFile = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\/[^\s"]+\.(mp4|m4v|webm|mov)(\?[^\s"]*)?$/i.test(value)
  const listsIn = (text: string) => {
    const clear = text.replace(/\\u002f/gi, '/').replace(/\\u0026/gi, '&').replace(/\\\//g, '/').replace(/&amp;/g, '&')
    return [...clear.matchAll(/(?:https?:)?\/\/[^\s"'<>\\]+\.(?:m3u8|mpd)(?:\?[^\s"'<>\\]*)?/gi)].flatMap(([address]) => URL.parse(address, document.baseURI)?.href ?? [])
  }
  const numberIn = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  const sizeOf = (entry: Record<string, unknown>, address: string) => {
    const named = /(\d{3,4})x(\d{3,4})/.exec(address)
    const area = numberIn(entry.width) * numberIn(entry.height) || (named ? Number(named[1]) * Number(named[2]) : 0)
    return area * 1000 + (numberIn(entry.bitrate) || numberIn(entry.bit_rate) || numberIn(entry.bandwidth)) / 1000
  }

  const near = new Set<string>()
  const lookIn = (start: unknown): VideoFile[] => {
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
          else if (typeof inner === 'string' && inner.length < 4000) for (const list of listsIn(inner)) near.add(list)
          else if (typeof inner === 'object' && inner !== null) next.push(inner)
        }
      }
      waiting = next
    }
    return files
  }

  const poster = media instanceof HTMLVideoElement ? media.poster : ''
  const above = (element: Element) => element.parentElement ?? ((element.getRootNode() as ShadowRoot).host as Element | undefined) ?? null
  let files: VideoFile[] = []
  for (let element: Element | null = media; element; element = above(element)) {
    const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'))
    if (!key) continue
    let owner = (element as unknown as Record<string, { memoizedProps?: unknown; return?: unknown } | undefined>)[key]
    const isNamed = /\/\d{12,}\//.test(poster)
    for (let height = 0, last = HIGHEST_OWNER; owner && height < last; height++, owner = owner.return as typeof owner) {
      const more = lookIn(owner.memoizedProps)
      if ((more.length || near.size) && last === HIGHEST_OWNER) last = isNamed ? height + FURTHER_OWNERS : height
      files = [...files, ...more]
    }
    break
  }

  let element: Element | null = media
  for (let height = 0; element && height < NEAREST && element !== document.body; height++, element = above(element)) {
    for (const { value } of element.attributes) if (value.length < 20_000) for (const list of listsIn(value)) near.add(list)
    const vue = element as unknown as { __vueParentComponent?: { props?: unknown }; __vue__?: { $props?: unknown } }
    files = [...files, ...lookIn(vue.__vueParentComponent?.props), ...lookIn(vue.__vue__?.$props)]
  }

  const playing = media.currentSrc
  const mentioned = new Set<string>()
  let family: string[] = []
  const familyIn = (value: unknown, depth: number): string[] => {
    if (isFile(value)) return [value]
    if (typeof value !== 'object' || value === null || depth > DEEPEST_JSON || family.length) return []
    const found = [...new Set(Object.values(value).flatMap((inner) => familyIn(inner, depth + 1)))]
    if (!family.length && found.length > 1 && found.includes(playing)) family = found
    return found
  }
  for (const script of document.querySelectorAll('script:not([src])')) {
    const text = script.textContent ?? ''
    if (!text || text.length > LONGEST_SCRIPT) continue
    for (const list of listsIn(text)) mentioned.add(list)
    if (!family.length && /json/.test((script as HTMLScriptElement).type) && isFile(playing) && text.includes(playing.split('/').at(-1)!)) {
      try {
        familyIn(JSON.parse(text), 0)
      } catch {
        continue
      }
    }
  }
  return { files, poster, near: [...near].slice(0, 20), mentioned: [...mentioned].slice(0, 20), family: family.slice(0, 12) }
}

export function bestVideo({ files, poster }: Pick<PageData, 'files' | 'poster'>): string {
  const mediaId = /\/(\d{12,})\//.exec(poster)?.[1]
  const isOnlyOne = new Set(files.map(({ address }) => address)).size === 1
  const own = mediaId ? files.filter(({ address }) => address.includes(`/${mediaId}/`)) : isOnlyOne ? files : []
  return own.reduce((best, file) => (file.size > best.size ? file : best), { address: '', size: -1 }).address
}

const TAG = 'data-crumbs-looking'
const LONGEST_LOOK_MS = 800

export function pageDataNear(tabId: number, frameId: number, id: string, ask: AskPage): Promise<PageData | null> {
  const tooLate = new Promise<null>((give) => setTimeout(give, LONGEST_LOOK_MS, null))
  return Promise.race([lookFor(tabId, frameId, id, ask), tooLate])
}

async function lookFor(tabId: number, frameId: number, id: string, ask: AskPage): Promise<PageData | null> {
  const tag = crypto.randomUUID()
  try {
    await ask('media-tag', { id, attribute: TAG, tag })
    const [found] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', func: readPageData, args: [TAG, tag] })
    return found?.result ?? null
  } catch {
    return null
  } finally {
    await ask('media-untag', { id, attribute: TAG }).catch(() => {})
  }
}
