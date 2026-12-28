import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { PlayingSong } from '@shared/capture'

export interface FrontPage {
  pageUrl: string
  pageTitle: string
  source: string
}

const CHROMIUM_BROWSERS = new Set([
  'com.google.Chrome', 'com.google.Chrome.beta', 'com.google.Chrome.canary', 'com.brave.Browser', 'com.microsoft.edgemac',
  'company.thebrowser.Browser', 'company.thebrowser.dia', 'com.vivaldi.Vivaldi', 'com.operasoftware.Opera', 'org.chromium.Chromium'
])
const SAFARI = new Set(['com.apple.Safari', 'com.apple.SafariTechnologyPreview'])

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((done) => {
    execFile(file, args, { timeout, encoding: 'utf8' }, (error, stdout) => done(error ? '' : stdout.trim()))
  })
}

const script = (lines: string[], timeout: number) => run('/usr/bin/osascript', lines.flatMap((line) => ['-e', line]), timeout)

export function parseFrontApp(output: string): { bundleId: string; name: string } {
  return {
    bundleId: /"CFBundleIdentifier"="([^"]+)"/.exec(output)?.[1] ?? '',
    name: /"LSDisplayName"="([^"]+)"/.exec(output)?.[1] ?? ''
  }
}

export function parsePage(output: string): { pageUrl: string; pageTitle: string } {
  const [url = '', ...title] = output.split('\n')
  if (!/^https?:\/\//i.test(url)) return { pageUrl: '', pageTitle: '' }
  return { pageUrl: url, pageTitle: title.join(' ').trim() }
}

export function parseSong(output: string): PlayingSong | null {
  const [title = '', artist = '', address = '', artworkUrl = ''] = output.split('\n').map((line) => line.trim())
  if (!title) return null
  const track = /^spotify:track:(\w+)$/.exec(address)?.[1]
  return { title, artist, url: track ? `https://open.spotify.com/track/${track}` : '', artworkUrl }
}

export async function readFrontPage(): Promise<FrontPage> {
  const nothing = { pageUrl: '', pageTitle: '', source: '' }
  if (process.platform !== 'darwin') return nothing
  const front = await run('/usr/bin/lsappinfo', ['front'], 500)
  if (!front) return nothing
  const app = parseFrontApp(await run('/usr/bin/lsappinfo', ['info', '-only', 'bundleid,name', front], 500))
  const target = CHROMIUM_BROWSERS.has(app.bundleId) ? 'active tab of front window' : SAFARI.has(app.bundleId) ? 'front document' : ''
  if (!target) return { ...nothing, source: app.name }
  const title = SAFARI.has(app.bundleId) ? 'name' : 'title'
  const page = parsePage(await script([
    `tell application id "${app.bundleId}"`,
    `return (URL of ${target}) & linefeed & (${title} of ${target})`,
    'end tell'
  ], 4000))
  return { ...page, source: page.pageUrl ? '' : app.name }
}

async function findOnAppleMusic(song: PlayingSong): Promise<PlayingSong> {
  const query = new URLSearchParams({ term: `${song.artist} ${song.title}`, entity: 'song', limit: '1' })
  try {
    const response = await fetch(`https://itunes.apple.com/search?${query}`, { signal: AbortSignal.timeout(2500) })
    const match = (await response.json()).results?.[0]
    if (!match) return song
    return { ...song, url: match.trackViewUrl ?? '', artworkUrl: String(match.artworkUrl100 ?? '').replace('100x100', '600x600') }
  } catch {
    return song
  }
}

async function readMacSong(): Promise<PlayingSong | null> {
  const spotify = parseSong(await script([
    'if application id "com.spotify.client" is not running then return ""',
    'tell application id "com.spotify.client"',
    'if player state is not playing then return ""',
    'return (name of current track) & linefeed & (artist of current track) & linefeed & (spotify url of current track) & linefeed & (artwork url of current track)',
    'end tell'
  ], 4000))
  if (spotify) return spotify
  const music = parseSong(await script([
    'if application id "com.apple.Music" is not running then return ""',
    'tell application id "com.apple.Music"',
    'if player state is not playing then return ""',
    'return (name of current track) & linefeed & (artist of current track)',
    'end tell'
  ], 4000))
  return music && findOnAppleMusic(music)
}

const PLAYER_PREFIX = 'org.mpris.MediaPlayer2.'
const LARGEST_ARTWORK_BYTES = 4 * 1024 * 1024

interface PlayerState {
  isPlaying: boolean
  title: string
  artist: string
  url: string
  artworkUrl: string
}

interface BusctlValue {
  type: string
  data: unknown
}

const asText = (value: unknown): string => (typeof value === 'string' ? value : Array.isArray(value) ? value.filter((part) => typeof part === 'string').join(', ') : '')

export function parseBusctlPlayer(output: string): PlayerState | null {
  try {
    const [properties] = (JSON.parse(output) as { data: [Record<string, BusctlValue>] }).data
    const metadata = (properties['Metadata']?.data ?? {}) as Record<string, BusctlValue>
    return {
      isPlaying: properties['PlaybackStatus']?.data === 'Playing',
      title: asText(metadata['xesam:title']?.data),
      artist: asText(metadata['xesam:artist']?.data),
      url: asText(metadata['xesam:url']?.data),
      artworkUrl: asText(metadata['mpris:artUrl']?.data)
    }
  } catch {
    return null
  }
}

export function parseGdbusPlayer(output: string): PlayerState | null {
  const textAfter = (key: string) => {
    const quoted = new RegExp(`'${key}': <\\[?(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`).exec(output)
    return (quoted?.[1] ?? quoted?.[2] ?? '').replace(/\\(.)/g, '$1')
  }
  if (!output.includes('PlaybackStatus')) return null
  return {
    isPlaying: textAfter('PlaybackStatus') === 'Playing',
    title: textAfter('xesam:title'),
    artist: textAfter('xesam:artist'),
    url: textAfter('xesam:url'),
    artworkUrl: textAfter('mpris:artUrl')
  }
}

const playersIn = (output: string) => [...new Set(output.match(/org\.mpris\.MediaPlayer2\.[\w.-]+/g) ?? [])]

async function readLinuxPlayers(): Promise<PlayerState[]> {
  const object = '/org/mpris/MediaPlayer2'
  const properties = 'org.freedesktop.DBus.Properties'
  const player = 'org.mpris.MediaPlayer2.Player'
  const bus = ['org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus'] as const
  const viaBusctl = await run('busctl', ['--user', '--json=short', 'call', ...bus, 'ListNames'], 800)
  const ask = viaBusctl
    ? async (name: string) => parseBusctlPlayer(await run('busctl', ['--user', '--json=short', 'call', name, object, properties, 'GetAll', 's', player], 800))
    : async (name: string) => parseGdbusPlayer(await run('gdbus', ['call', '--session', '--dest', name, '--object-path', object, '--method', `${properties}.GetAll`, player], 800))
  const names = playersIn(viaBusctl || await run('gdbus', ['call', '--session', '--dest', bus[0], '--object-path', bus[1], '--method', `${bus[2]}.ListNames`], 800))
  const states = await Promise.all(names.filter((name) => name.startsWith(PLAYER_PREFIX)).map(ask))
  return states.filter((state) => state !== null)
}

async function embeddedArtwork(address: string): Promise<string> {
  if (!address.startsWith('file:')) return /^(https?|data):/i.test(address) ? address : ''
  try {
    const bytes = await readFile(fileURLToPath(address))
    if (bytes.length > LARGEST_ARTWORK_BYTES) return ''
    const mime = bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0xff ? 'image/jpeg' : bytes[0] === 0x52 ? 'image/webp' : ''
    return mime && `data:${mime};base64,${bytes.toString('base64')}`
  } catch {
    return ''
  }
}

async function readLinuxSong(): Promise<PlayingSong | null> {
  const playing = (await readLinuxPlayers()).filter((state) => state.isPlaying && state.title)
  const best = playing.find((state) => state.artist) ?? playing[0]
  if (!best) return null
  const { title, artist, url, artworkUrl } = best
  return { title, artist, url: /^https?:/i.test(url) ? url : '', artworkUrl: await embeddedArtwork(artworkUrl) }
}

export async function readPlayingSong(): Promise<PlayingSong | null> {
  if (process.platform === 'darwin') return readMacSong()
  return process.platform === 'linux' ? readLinuxSong() : null
}

const BROWSER_NAMES = /^(google chrome|chromium|firefox|brave|microsoft edge|zen|vivaldi|opera|librewolf|navigator)$/i

export function pageOfWindow(window: { title: string; appName: string }): FrontPage {
  const parts = window.title.split(/\s+[-–—]\s+/)
  const last = parts.at(-1)?.toLowerCase() ?? ''
  const app = window.appName.toLowerCase()
  const endsWithApp = parts.length > 1 && !!app && (last.includes(app) || app.includes(last) || (BROWSER_NAMES.test(app) && last.includes('browser')))
  const suffix = endsWithApp ? window.title.lastIndexOf(parts.at(-1)!) : window.title.length
  const pageTitle = window.title.slice(0, suffix).replace(/\s+[-–—]\s*$/, '').trim()
  return { pageUrl: '', pageTitle, source: window.appName }
}
