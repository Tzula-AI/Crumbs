import { pictureAddress } from './parts'

export interface OfferedPicture {
  shown: string
  offered: string[]
}

const PICTURE_FILE = /\.(jpe?g|png|webp|avif|gif|svg|jxl|tiff?|bmp)(?:[?#]|$)/i
const LAZY = ['data-original', 'data-full', 'data-full-src', 'data-fullsrc', 'data-zoom', 'data-zoom-image', 'data-zoom-src', 'data-large', 'data-large_image', 'data-large-src', 'data-hires', 'data-high-res-src', 'data-orig-file', 'data-large-file', 'data-src', 'data-lazy-src', 'data-lazy']
const LAZY_SETS = ['data-srcset', 'data-lazy-srcset']
const MOST_OFFERED = 12
const HIGHEST_HOLDER = 4

export function srcsetInOrder(srcset: string): string[] {
  return [...srcset.matchAll(/([^\s,]\S*[^\s,])(?:\s+(\d+(?:\.\d+)?)([wx]))?\s*(?:,|$)/g)]
    .map(([, address, size]) => ({ address, size: Number(size ?? 1) }))
    .toSorted((one, other) => other.size - one.size)
    .map(({ address }) => address)
}

function describedPictures(page: Document): string[] {
  const named = [...page.querySelectorAll<HTMLMetaElement>('meta[property="og:image"], meta[property="og:image:url"]')].map(({ content }) => content)
  const written = [...page.querySelectorAll('script[type="application/ld+json"]')].slice(0, 5).flatMap(({ textContent }) =>
    [...(textContent ?? '').slice(0, 200_000).matchAll(/"(?:contentUrl|image|url)"\s*:\s*\[?\s*"([^"]+)"/g)].map(([, address]) => address.replace(/\\\//g, '/')).filter((address) => PICTURE_FILE.test(address)))
  return [...named, ...written].slice(0, 3)
}

export function offeredPicture(element: Element): OfferedPicture {
  const image = element instanceof HTMLImageElement ? element : element.querySelector('img')
  const widest = pictureAddress(element)
  const shown = image?.currentSrc || image?.src || widest
  const sources = image?.closest('picture')?.querySelectorAll('source') ?? []
  const holders: Element[] = []
  for (let holder: Element | null = element; holder && holders.length < HIGHEST_HOLDER; holder = holder.parentElement) holders.push(holder)
  const link = element.closest('a')?.href ?? ''
  const found = [
    ...holders.flatMap((holder) => LAZY.map((name) => holder.getAttribute(name) ?? '')),
    ...(PICTURE_FILE.test(link) ? [link] : []),
    ...[image?.srcset ?? '', ...[...sources].map(({ srcset }) => srcset), ...LAZY_SETS.map((name) => image?.getAttribute(name) ?? '')].map((set) => srcsetInOrder(set)[0] ?? ''),
    widest,
    ...(image ? describedPictures(element.ownerDocument) : [])
  ]
  const offered = found.flatMap((address) => (address ? URL.parse(address, element.baseURI)?.href ?? [] : [])).filter((address) => /^https?:/.test(address) && address !== shown)
  return { shown, offered: [...new Set(offered)].slice(0, MOST_OFFERED) }
}
