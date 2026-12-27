import { execFile } from 'node:child_process'
import type { PlayingSong } from '@shared/types'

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

export async function readPlayingSong(): Promise<PlayingSong | null> {
  if (process.platform !== 'darwin') return null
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
