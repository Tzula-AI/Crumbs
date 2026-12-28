import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest'
import type { UpdateStatus } from '../../src/shared/updates'
import { Updates, type UpdatesOptions } from '../../src/main/updates'
import type { Installer } from '../../src/main/updates/install'
import { fileNameFor } from '../../src/main/updates/release'
import { fetchFrom, github, RELEASES_REPO, type RequestOnce } from '../../src/main/updates/source'
import { isNewer } from '../../src/main/updates/version'

const content = Buffer.from('a new Crumbs'.repeat(500))
const sha256 = createHash('sha256').update(content).digest('hex')
const name = 'Crumbs-0.1.3-linux-x64.tar.gz'
const latest = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`
const downloads = `https://github.com/${RELEASES_REPO}/releases/download/v0.1.3`
const stored = 'https://release-assets.githubusercontent.com/file'

let dir: string
let release: Record<string, unknown>
let replies: Record<string, (init: RequestInit) => Response>
let asked: string[]
let told: UpdateStatus[]
let installer: { [key in keyof Installer]: Mock<Installer[key]> }
const quit = vi.fn<() => void>()
const showFile = vi.fn<(path: string) => void>()

const to = (location: string) => () => new Response(null, { status: 302, headers: { location } })
const asset = (assetName: string, size: number, digest?: string) => ({ name: assetName, size, digest, browser_download_url: `${downloads}/${assetName}` })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crumbs-updates-'))
  release = { tag_name: 'v0.1.3', draft: false, prerelease: false, assets: [asset(name, content.length, `sha256:${sha256}`), asset('SHA256SUMS.txt', 100)] }
  replies = {
    [latest]: () => Response.json(release),
    [`${downloads}/SHA256SUMS.txt`]: () => new Response(`${'0'.repeat(64)}  Crumbs-0.1.3-intel.zip\n${sha256}  ${name}\n`),
    [`${downloads}/${name}`]: to(stored),
    [stored]: () => new Response(content)
  }
  asked = []
  told = []
  installer = { advice: vi.fn(async () => ''), prepare: vi.fn(async () => {}), finish: vi.fn(async () => {}), cleanUp: vi.fn(async () => {}) }
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.clearAllMocks()
  vi.useRealTimers()
})

const requestOnce: RequestOnce = async (address, init) => {
  asked.push(address)
  init.signal?.throwIfAborted()
  return replies[address]?.(init) ?? new Response(null, { status: 404 })
}
const open = (changes: Partial<UpdatesOptions> = {}) => new Updates({
  dir, api: github.api, currentVersion: '0.1.1', computer: { platform: 'linux', arch: 'x64', isTranslated: false }, checksByItself: false,
  fetcher: fetchFrom(github, requestOnce), installer, remove: (path) => rm(path, { recursive: true, force: true }), changed: (status) => told.push(status), showFile, quit, retryAfterMs: [], ...changes
})
async function found(): Promise<Updates> {
  const updates = open()
  expect(await updates.checkForUpdate()).toMatchObject({ state: 'available', newVersion: '0.1.3', totalBytes: content.length })
  return updates
}

test.each([
  ['0.1.2', '0.1.1', true], ['v0.1.10', '0.1.9', true], ['1.0.0', '0.99.99', true], ['0.2.0', '0.2.0-beta.1', true],
  ['0.1.1', '0.1.1', false], ['0.1.0', '0.1.1', false], ['0.9.9', '1.0.0', false], ['0.2.0-beta.1', '0.1.1', false], ['nightly', '0.1.1', false], ['0.2', '0.1.1', false]
])('%s after %s: newer is %s', (candidate, current, expected) => {
  expect(isNewer(candidate, current)).toBe(expected)
})

test.each([
  ['darwin', 'arm64', false, 'Crumbs-1.2.3-apple-silicon.zip'], ['darwin', 'x64', true, 'Crumbs-1.2.3-apple-silicon.zip'], ['darwin', 'x64', false, 'Crumbs-1.2.3-intel.zip'],
  ['win32', 'x64', false, 'Crumbs-1.2.3-windows-x64.exe'], ['linux', 'x64', false, 'Crumbs-1.2.3-linux-x64.tar.gz'], ['linux', 'arm64', false, null]
] as const)('%s on %s (translated: %s) takes %s', (platform, arch, isTranslated, expected) => {
  expect(fileNameFor('1.2.3', { platform, arch, isTranslated })).toBe(expected)
})

test('nothing is downloaded before the button, then the checked file waits for a restart', async () => {
  const updates = await found()
  expect(asked).toEqual([latest])
  expect(await updates.downloadUpdate()).toMatchObject({ state: 'ready', problem: '' })
  expect(readFileSync(join(dir, '0.1.3', name))).toEqual(content)
  expect(quit).not.toHaveBeenCalled()
  await updates.restartToUpdate()
  expect(installer.prepare).toHaveBeenCalledWith(join(dir, '0.1.3', name), '0.1.3')
  expect(quit).toHaveBeenCalledOnce()
  expect(installer.finish).not.toHaveBeenCalled()
  expect(await updates.finish(false)).toBe(false)
  expect(installer.finish).toHaveBeenCalledOnce()
})

test.each([{ draft: true }, { prerelease: true }, { tag_name: 'v0.1.1' }, { tag_name: 'v0.1.0' }, { tag_name: 'v0.2.0-beta.1' }])('a release with %o is not offered', async (changes) => {
  Object.assign(release, changes)
  expect(await open().checkForUpdate()).toMatchObject({ state: 'newest', newVersion: '', problem: '' })
})

test('a hidden repository is silent by itself and a plain sentence for the button', async () => {
  replies[latest] = () => new Response('{}', { status: 404 })
  const updates = open()
  expect(await updates.look(false)).toMatchObject({ state: 'idle', problem: '' })
  expect(told).toEqual([])
  expect(await updates.checkForUpdate()).toMatchObject({ state: 'idle', problem: 'No downloads have been published yet.' })
})

test('only a packaged app checks by itself', async () => {
  vi.useFakeTimers()
  await open().start()
  await vi.advanceTimersByTimeAsync(24 * 3600_000)
  expect(asked).toEqual([])
  await open({ checksByItself: true }).start()
  await vi.advanceTimersByTimeAsync(11_000)
  expect(asked).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(6 * 3600_000)
  expect(asked).toHaveLength(2)
})

test.each([
  ['other bytes', () => { replies[stored] = () => new Response(Buffer.alloc(content.length)) }, 'The download was damaged. Try again.'],
  ['too many bytes', () => { replies[stored] = () => new Response(Buffer.concat([content, content])) }, 'The download was damaged. Try again.'],
  ['too few bytes', () => { replies[stored] = () => new Response(content.subarray(1)) }, 'The download stopped. Check your connection and try again.'],
  ['no line in the sums', () => { replies[`${downloads}/SHA256SUMS.txt`] = () => new Response('') }, 'The download could not be checked, so it was refused.'],
  ['another digest', () => { release.assets = [asset(name, content.length, `sha256:${'1'.repeat(64)}`), asset('SHA256SUMS.txt', 100)] }, 'The download could not be checked, so it was refused.'],
  ['a redirect to another host', () => { replies[`${downloads}/${name}`] = to('https://github.com.example.com/file') }, 'The download led to an address that is not GitHub, so it was refused.'],
  ['a redirect without encryption', () => { replies[`${downloads}/${name}`] = to('http://github.com/file') }, 'The download led to an address that is not GitHub, so it was refused.']
])('a download with %s is refused', async (_name, spoil, problem) => {
  spoil()
  const updates = await found()
  expect(await updates.downloadUpdate()).toMatchObject({ state: 'available', problem })
  expect(existsSync(join(dir, '0.1.3', name))).toBe(false)
  expect(asked.every((address) => github.allows(new URL(address)))).toBe(true)
  await updates.restartToUpdate()
  expect(quit).not.toHaveBeenCalled()
})

test('cancelling stops the download and leaves no files', async () => {
  replies[stored] = ({ signal }) => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(content.subarray(0, 100))
      signal?.addEventListener('abort', () => stream.error(signal.reason))
    }
  }))
  const updates = await found()
  const done = updates.downloadUpdate()
  await vi.waitFor(() => expect(existsSync(join(dir, '0.1.3', `${name}.part`))).toBe(true))
  replies[stored] = () => new Response(content)
  await updates.cancelUpdate()
  expect(await done).toMatchObject({ state: 'available', problem: '' })
  expect(readdirSync(dir)).toEqual([])
  expect(await updates.downloadUpdate()).toMatchObject({ state: 'ready' })
})

test('a file changed after the download is not installed', async () => {
  const updates = await found()
  await updates.downloadUpdate()
  writeFileSync(join(dir, '0.1.3', name), 'something else')
  expect(await updates.restartToUpdate()).toMatchObject({ state: 'available', problem: 'Crumbs 0.1.3 could not be installed. You still have 0.1.1.' })
  expect(installer.prepare).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
})

test('a copy that can not replace itself shows the file and what to do', async () => {
  installer.advice.mockResolvedValue('Move Crumbs to Applications.')
  const updates = await found()
  expect(await updates.downloadUpdate()).toMatchObject({ state: 'by-hand', advice: 'Move Crumbs to Applications.' })
  await updates.restartToUpdate()
  expect(quit).not.toHaveBeenCalled()
  await updates.showUpdate()
  expect(showFile).toHaveBeenCalledWith(join(dir, '0.1.3', name))
})

test('a failed install opens the old app again, which says so once and clears old files', async () => {
  installer.finish.mockRejectedValue(new Error('no'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const updates = await found()
  await updates.downloadUpdate()
  await updates.restartToUpdate()
  expect(await updates.finish(false)).toBe(true)

  mkdirSync(join(dir, '0.1.0'))
  const next = open()
  await next.start()
  expect(await next.updateStatus()).toMatchObject({ problem: 'Crumbs 0.1.3 could not be installed. You still have 0.1.1.' })
  expect(readdirSync(dir)).toEqual(['0.1.3'])
  const later = open()
  await later.start()
  expect(await later.updateStatus()).toMatchObject({ problem: '' })
  const updated = open({ currentVersion: '0.1.3' })
  await updated.start()
  expect(readdirSync(dir)).toEqual([])
})

test('quitting without an update keeps what quitting did before', async () => {
  const updates = open()
  expect([await updates.finish(true), await updates.finish(false)]).toEqual([true, false])
  expect(installer.finish).not.toHaveBeenCalled()
})
