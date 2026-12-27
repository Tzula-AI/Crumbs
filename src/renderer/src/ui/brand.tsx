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

const PROVIDER_MARKS = {
  anthropic: 'M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z',
  openai: 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
  openrouter: 'M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z'
} as const

export type ProviderMark = keyof typeof PROVIDER_MARKS

export function ProviderLogo({ provider, size = 16 }: { provider: ProviderMark; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={PROVIDER_MARKS[provider]} /></svg>
}
