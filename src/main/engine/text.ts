export const maxTags = 12

export function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.\ud800-\udbff-]+$/, '')
}

export function normalizeTag(tag: string): string {
  return shorten(tag.replace(/^[\s#]+/, ''), 40).toLowerCase()
}

export function normalizeTags(tags: readonly unknown[]): string[] {
  const clean = tags.filter((tag) => typeof tag === 'string').map(normalizeTag).filter(Boolean)
  return [...new Set(clean)]
}

export function parseWebUrl(text: string): URL | null {
  const trimmed = text.trim()
  return /^https?:\/\/\S+$/i.test(trimmed) ? URL.parse(trimmed) : null
}

export function hostName(url: URL): string {
  return url.hostname.replace(/^www\./, '')
}

const siteNames: Record<string, string> = {
  'apple.com': 'Apple',
  'are.na': 'Are.na',
  'bandcamp.com': 'Bandcamp',
  'behance.net': 'Behance',
  'dribbble.com': 'Dribbble',
  'facebook.com': 'Facebook',
  'github.com': 'GitHub',
  'instagram.com': 'Instagram',
  'medium.com': 'Medium',
  'music.apple.com': 'Apple Music',
  'music.youtube.com': 'YouTube Music',
  'pinterest.com': 'Pinterest',
  'reddit.com': 'Reddit',
  'soundcloud.com': 'SoundCloud',
  'spotify.com': 'Spotify',
  'tidal.com': 'Tidal',
  'tiktok.com': 'TikTok',
  'tumblr.com': 'Tumblr',
  'twitter.com': 'X',
  'vimeo.com': 'Vimeo',
  'x.com': 'X',
  'youtu.be': 'YouTube',
  'youtube.com': 'YouTube'
}

export function knownSiteName(url: URL): string {
  const labels = hostName(url).split('.')
  for (let from = 0; from < labels.length - 1; from++) {
    const name = siteNames[labels.slice(from).join('.')]
    if (name) return name
  }
  return ''
}
