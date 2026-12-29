type Rule = (address: URL) => string | string[] | null

const changed = (address: URL, change: (address: URL) => void): string => {
  const next = new URL(address)
  change(next)
  return next.href
}

function arenaFile({ pathname }: URL): string | null {
  try {
    const { bucket, key } = JSON.parse(atob(pathname.slice(1).replace(/-/g, '+').replace(/_/g, '/'))) as { bucket?: string; key?: string }
    return bucket === 'arena_images' && key && /^\d+\/original_\w+\.\w+$/.test(key) ? `https://d2w9rnfcy7mm78.cloudfront.net/${key}` : null
  } catch {
    return null
  }
}

export function videoOriginals(address: string): string[] {
  const [, before, file] = /^https:\/\/(?:upload|thumb)\.wikimedia\.org(\/wikipedia\/[\w-]+)\/(?:transcoded|(?:[\w-]+\/)?thumb)(\/\w\/\w\w\/[^/]+\.(?:webm|ogv|mp4|mov))\/[^/]+$/i.exec(address) ?? []
  return file ? [`https://upload.wikimedia.org${before}${file}`] : []
}

const RULES: [RegExp, Rule][] = [
  [/^pbs\.twimg\.com$/, (address) => {
    if (/^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(address.pathname)) return ['orig', '4096x4096'].map((size) => changed(address, (next) => next.searchParams.set('name', size)))
    if (address.pathname.startsWith('/profile_images/')) return changed(address, (next) => { next.pathname = next.pathname.replace(/_(normal|bigger|mini|\d+x\d+)(?=\.\w+$)/, '') })
    return null
  }],
  [/^i\.pinimg\.com$/, (address) => changed(address, (next) => { next.pathname = next.pathname.replace(/^\/\d+x\d*(_\w+)?\//, '/originals/') })],
  [/^preview\.redd\.it$/, (address) => {
    const file = /(?:^|-)(\w+\.\w+)$/.exec(address.pathname.slice(1))?.[1]
    return file ? `https://i.redd.it/${file}` : null
  }],
  [/(^|\.)googleusercontent\.com$/, (address) => changed(address, (next) => { next.pathname = next.pathname.replace(/=[\w-]+$/, '=s0') })],
  [/^i\.ytimg\.com$/, (address) => changed(address, (next) => {
    next.pathname = next.pathname.replace(/\/(default|mqdefault|hqdefault|sddefault|hq720)\.jpg$/, '/maxresdefault.jpg')
    next.search = ''
  })],
  [/^(upload|thumb)\.wikimedia\.org$/, ({ pathname }) => {
    const [, before, file] = /^(\/wikipedia\/[\w-]+)\/thumb(\/\w\/\w\w\/[^/]+)\/[^/]+$/.exec(pathname) ?? []
    return file ? `https://upload.wikimedia.org${before}${file}` : null
  }],
  [/^mir-s3-cdn-cf\.behance\.net$/, (address) => (/^\/project_modules\/[^/]+\//.test(address.pathname)
    ? ['source', 'fs'].map((size) => changed(address, (next) => { next.pathname = next.pathname.replace(/^\/project_modules\/[^/]+\//, `/project_modules/${size}/`) })) : null)],
  [/^images\.are\.na$/, arenaFile]
]

const SIGNED = /^(sig|signature|sign|token|expires?|exp|policy|hmac|hash|key-pair-id|oh|oe|x-amz-.*|x-goog-.*)$/i
const RESIZING = /^(w|h|width|height|resize|fit|crop|q|quality|qlt|size|sz|dpr|auto|format|fm|fmt|rect|ar|scale|scl|wid|hei|imwidth|imheight|im|strip|vertical|maxwidth|maxheight|max-w|max-h|max|min|op_sharpen|ixlib|ixid|cs|usm)$/i

function isSigned({ searchParams }: URL): boolean {
  return [...searchParams].some(([name, value]) => SIGNED.test(name) || (name === 's' && /^[\da-f]{16,}$/i.test(value)))
}

function withoutResizing(address: URL): string[] {
  if (isSigned(address)) return []
  const found: string[] = []
  const inner = address.searchParams.get('url')
  if (/\/_next\/image\/?$|\/_vercel\/image$/.test(address.pathname) && inner) found.push(new URL(inner, address).href)
  const [, behind] = /^\/cdn-cgi\/image\/[^/]+\/(.+)$/.exec(address.pathname) ?? []
  if (behind) found.push(new URL(/^https?:/.test(behind) ? behind.replace(/^(https?:)\/+/, '$1//') : `/${behind}`, address).href)
  if (!/\/s--[\w-]+--\//.test(address.pathname) && /\/(image|private)?\/?upload\/(?:[a-z]{1,3}_[^/]+\/)+/.test(address.pathname)) found.push(changed(address, (next) => { next.pathname = next.pathname.replace(/\/upload\/(?:[a-z]{1,3}_[^/]+\/)+/, '/upload/') }))
  if (/-\d{2,5}x\d{2,5}(?=\.\w+$)/.test(address.pathname)) found.push(changed(address, (next) => { next.pathname = next.pathname.replace(/-\d{2,5}x\d{2,5}(?=\.\w+$)/, '') }))
  if (/_(\d{2,5}x\d{0,5}|x\d{2,5})(_crop_\w+)?(@\dx)?(?=\.\w+$)/.test(address.pathname)) found.push(changed(address, (next) => { next.pathname = next.pathname.replace(/_(\d{2,5}x\d{0,5}|x\d{2,5})(_crop_\w+)?(@\dx)?(?=\.\w+$)/, '') }))
  const names = [...address.searchParams.keys()].filter((name) => RESIZING.test(name))
  if (names.length) found.push(changed(address, (next) => { for (const name of names) next.searchParams.delete(name) }))
  return found
}

export interface Candidate {
  address: string
  isKnownSite: boolean
}

export function largerFirst(addresses: string[]): Candidate[] {
  const parsed = addresses.flatMap((address) => (/^https?:/.test(address) ? URL.parse(address) ?? [] : []))
  const known = parsed.flatMap((address) => [RULES.find(([host]) => host.test(address.hostname))?.[1](address) ?? []].flat())
  const plain = parsed.flatMap(withoutResizing)
  const all = [...known.map((address) => ({ address, isKnownSite: true })), ...[...plain, ...addresses].map((address) => ({ address, isKnownSite: false }))]
  return [...new Map(all.toReversed().map((candidate) => [candidate.address, candidate])).values()].toReversed()
}
