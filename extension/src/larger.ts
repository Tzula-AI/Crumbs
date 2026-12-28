type Rule = (address: URL) => string | string[] | null

const changed = (address: URL, change: (address: URL) => void): string => {
  const next = new URL(address)
  change(next)
  return next.href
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
  })]
]

export function largestFirst(address: string): string[] {
  const parsed = /^https?:/.test(address) ? URL.parse(address) : null
  const larger = parsed && RULES.find(([host]) => host.test(parsed.hostname))?.[1](parsed)
  return [...new Set([larger ?? [], address].flat())]
}
