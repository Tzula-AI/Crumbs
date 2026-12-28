import type { ModelFile } from '../local/manifest'
import { RELEASES_REPO } from './source'
import { isNewer } from './version'

const ANSWER_LIMIT_MS = 30_000
const SUMS_NAME = 'SHA256SUMS.txt'
const MOST_SUMS_BYTES = 100_000
const unreachable = 'GitHub could not be reached. Check your connection and try again.'
const unchecked = 'The download could not be checked, so it was refused.'

interface Asset { name: string; size: number; browser_download_url: string; digest?: string | null }

export interface Release {
  version: string
  file: Omit<ModelFile, 'sha256'>
  digest: string
  sumsUrl: string
}

export interface Computer { platform: NodeJS.Platform; arch: string; isTranslated: boolean }

export function fileNameFor(version: string, { platform, arch, isTranslated }: Computer): string | null {
  if (platform === 'darwin') return `Crumbs-${version}-${arch === 'arm64' || isTranslated ? 'apple-silicon' : 'intel'}.zip`
  if (arch !== 'x64') return null
  if (platform === 'win32') return `Crumbs-${version}-windows-x64.exe`
  return platform === 'linux' ? `Crumbs-${version}-linux-x64.tar.gz` : null
}

function isAsset(value: unknown): value is Asset {
  const asset = value as Partial<Asset> | null
  return typeof asset?.name === 'string' && Number.isSafeInteger(asset.size) && typeof asset.browser_download_url === 'string'
}

function ask(fetcher: typeof fetch, address: string, signal?: AbortSignal): Promise<Response> {
  const limit = AbortSignal.timeout(ANSWER_LIMIT_MS)
  return fetcher(address, {
    headers: { accept: 'application/vnd.github+json, text/plain', 'user-agent': 'crumbs' },
    signal: signal ? AbortSignal.any([signal, limit]) : limit
  })
}

export async function newerRelease(fetcher: typeof fetch, api: string, currentVersion: string, computer: Computer): Promise<Release | null> {
  const reply = await ask(fetcher, `${api}/repos/${RELEASES_REPO}/releases/latest`).catch(() => null)
  if (reply?.status === 404) throw new Error('No downloads have been published yet.')
  if (reply?.status !== 200) throw new Error(unreachable)
  const found = (await reply.json().catch(() => null)) as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown } | null
  if (typeof found?.tag_name !== 'string' || !Array.isArray(found.assets)) throw new Error(unreachable)
  if (found.draft || found.prerelease || !isNewer(found.tag_name, currentVersion)) return null

  const version = found.tag_name.replace(/^v/, '')
  const assets = found.assets.filter(isAsset)
  const name = fileNameFor(version, computer)
  const file = assets.find((asset) => asset.name === name)
  const sums = assets.find((asset) => asset.name === SUMS_NAME)
  if (!file || !sums) throw new Error(`Crumbs ${version} has no download for this computer yet.`)
  return { version, file: { name: file.name, url: file.browser_download_url, bytes: file.size }, digest: file.digest ?? '', sumsUrl: sums.browser_download_url }
}

export async function expectedHash(fetcher: typeof fetch, { file, digest, sumsUrl }: Release, signal: AbortSignal): Promise<string> {
  const reply = await ask(fetcher, sumsUrl, signal)
  if (reply.status !== 200) throw new Error(unreachable)
  const sums = await reply.text()
  const lines = sums.length <= MOST_SUMS_BYTES ? sums.split(/\r?\n/) : []
  const hash = lines.map((line) => /^([\da-f]{64}) [ *](.+)$/i.exec(line)).find((found) => found?.[2] === file.name)?.[1].toLowerCase()
  if (!hash || (digest && digest.toLowerCase() !== `sha256:${hash}`)) throw new Error(unchecked)
  return hash
}
