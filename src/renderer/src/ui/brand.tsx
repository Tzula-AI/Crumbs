export type MusicService = 'spotify' | 'apple' | 'youtube' | 'soundcloud'

const HOSTS: [RegExp, MusicService][] = [
  [/(^|\.)spotify\.com$/, 'spotify'],
  [/(^|\.)music\.apple\.com$/, 'apple'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)soundcloud\.com$/, 'soundcloud']
]

const NAMES: Record<MusicService, string> = { spotify: 'Spotify', apple: 'Apple Music', youtube: 'YouTube', soundcloud: 'SoundCloud' }

export function musicServiceOf(url: string, source = ''): MusicService | null {
  let host = ''
  try { host = new URL(url).hostname } catch { host = '' }
  const byHost = HOSTS.find(([pattern]) => pattern.test(host))?.[1]
  if (byHost) return byHost
  const named = (Object.keys(NAMES) as MusicService[]).find(service => NAMES[service].toLowerCase() === source.toLowerCase())
  return named ?? null
}

export function ServiceLogo({ service, size = 16 }: { service: MusicService; size?: number }) {
  const shared = { width: size, height: size, viewBox: '0 0 24 24', role: 'img', 'aria-label': NAMES[service] } as const
  if (service === 'spotify') return <svg {...shared}><circle cx="12" cy="12" r="12" fill="#1ed760" /><path d="M6.4 9.1c3.6-1.1 8-.8 11.2 1M7 12.3c3-.9 6.6-.6 9.3 1M7.6 15.3c2.4-.7 5-.5 7.2.8" fill="none" stroke="#121212" strokeWidth="1.9" strokeLinecap="round" /></svg>
  if (service === 'apple') return <svg {...shared}><rect width="24" height="24" rx="5.6" fill="#fa243c" /><path d="M10 16.4V8.2l6.2-1.4v7.9" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" /><ellipse cx="8.4" cy="16.6" rx="1.9" ry="1.5" fill="#fff" /><ellipse cx="14.6" cy="14.9" rx="1.9" ry="1.5" fill="#fff" /></svg>
  if (service === 'youtube') return <svg {...shared}><rect y="3.6" width="24" height="16.8" rx="5" fill="#ff0033" /><path d="M9.8 8.4v7.2l6.2-3.6z" fill="#fff" /></svg>
  return <svg {...shared}><path d="M1.2 16.6v-3.2M3.6 17.4v-5.2M6 17.4V9.6M8.4 17.4V8" fill="none" stroke="#ff5500" strokeWidth="1.5" strokeLinecap="round" /><path d="M10.6 17.6V7.2c.9-.5 1.9-.8 3-.8 3 0 5.5 2.2 5.9 5.1.5-.2 1-.3 1.5-.3 1.7 0 3 1.4 3 3.2s-1.3 3.2-3 3.2z" fill="#ff5500" /></svg>
}
