import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest'
import { linuxInstaller, windowsInstaller, type Run } from '../../src/main/updates/install'
import { macInstaller, openOnMac, swapFolders } from '../../src/main/updates/mac'

let dir: string
let bundle: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crumbs-install-'))
  bundle = join(dir, 'Crumbs.app')
  makeFolder(bundle, 'old')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function makeFolder(path: string, version: string): void {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'version'), version)
}
const remove = (path: string) => rm(path, { recursive: true, force: true })
const versionIn = (path: string) => readFileSync(join(path, 'version'), 'utf8')

function macTools({ id = 'ai.tzula.crumbs', version = '0.1.3', isQuarantined = false } = {}) {
  return vi.fn<Run>(async (command, args) => {
    if (command.endsWith('ditto')) makeFolder(join(args[3], 'Crumbs.app'), 'new')
    if (args[0] === '-p' && !isQuarantined) throw new Error('No such xattr')
    return args[1] === 'CFBundleIdentifier' ? `${id}\n` : `${version}\n`
  })
}
const executable = () => join(bundle, 'Contents/MacOS/Crumbs')

test('a swap that fails halfway puts the old app back', async () => {
  await expect(swapFolders(bundle, join(dir, 'missing.app'), join(dir, 'old.app'))).rejects.toThrow('ENOENT')
  expect(versionIn(bundle)).toBe('old')
  expect(existsSync(join(dir, 'old.app'))).toBe(false)
})

test('a Mac app is swapped only at the end, and the old one stays until the new one has started', async () => {
  const startLater = vi.fn(async () => {})
  const installer = macInstaller(executable(), remove, macTools(), startLater)
  expect(await installer.advice()).toBe('')
  await installer.prepare('/download.zip', '0.1.3')
  expect(versionIn(bundle)).toBe('old')
  await installer.finish()
  expect(versionIn(bundle)).toBe('new')
  expect(versionIn(join(dir, '.crumbs-update/old.app'))).toBe('old')
  expect(startLater).toHaveBeenCalledOnce()
  await installer.cleanUp()
  expect(existsSync(join(dir, '.crumbs-update'))).toBe(false)
  expect(versionIn(bundle)).toBe('new')
})

test('a Mac app that can not be opened again is put back', async () => {
  const installer = macInstaller(executable(), remove, macTools(), async () => { throw new Error('no shell') })
  await installer.prepare('/download.zip', '0.1.3')
  await expect(installer.finish()).rejects.toThrow('no shell')
  expect(versionIn(bundle)).toBe('old')
})

const starts = 'rm -rf "$OLD"'
test.each([
  { macOS: 'refuses twice, then starts it', answers: ['exit 1', 'exit 1', starts], stays: 'new', asked: 3 },
  { macOS: 'says it refused, but starts it', answers: [`${starts}; exit 1`], stays: 'new', asked: 1 },
  { macOS: 'says it started, but starts nothing', answers: ['exit 0', starts], stays: 'new', asked: 2 },
  { macOS: 'always refuses', answers: ['exit 1', 'exit 1', 'exit 1', starts], stays: 'old', asked: 4 }
])('after an update macOS $macOS', ({ answers, stays, asked }) => {
  const [old, open, count] = ['old.app', 'open', 'count'].map((name) => join(dir, name))
  makeFolder(old, 'old')
  makeFolder(bundle, 'new')
  writeFileSync(count, '')
  const cases = answers.map((answer, at) => `${at + 1}) ${answer};;`).join('\n')
  writeFileSync(open, `#!/bin/sh\nprintf x >> "$COUNT"\ncase $(wc -c < "$COUNT" | tr -d ' ') in\n${cases}\nesac\n`, { mode: 0o755 })
  const { pid: ended } = spawnSync('true')
  spawnSync('/bin/sh', ['-c', openOnMac, 'crumbs-update', String(ended), bundle, old, open, '0', '0', '0'], { env: { ...process.env, OLD: old, COUNT: count } })
  expect(versionIn(bundle)).toBe(stays)
  expect(readFileSync(count, 'utf8')).toHaveLength(asked)
})

test.each([{ id: 'com.example.other' }, { version: '0.1.2' }])('a Mac download with %o is refused', async (wrong) => {
  const installer = macInstaller(executable(), remove, macTools(wrong))
  await expect(installer.prepare('/download.zip', '0.1.3')).rejects.toThrow('not the expected version')
  expect(existsSync(join(dir, '.crumbs-update'))).toBe(false)
  expect(versionIn(bundle)).toBe('old')
})

test('a quarantine mark is removed from the unpacked app only', async () => {
  const marks = (run: Mock<Run>) => run.mock.calls.filter(([, args]) => args[0] === '-dr').map(([, args]) => args.at(-1))
  const [clean, marked] = [macTools(), macTools({ isQuarantined: true })]
  await macInstaller(executable(), remove, clean).prepare('/download.zip', '0.1.3')
  await macInstaller(executable(), remove, marked).prepare('/download.zip', '0.1.3')
  expect(marks(clean)).toEqual([])
  expect(marks(marked)).toEqual([join(dir, '.crumbs-update/Crumbs.app')])
})

test.each([
  '/private/var/folders/x/AppTranslocation/1/d/Crumbs.app/Contents/MacOS/Crumbs', '/Volumes/Crumbs/Crumbs.app/Contents/MacOS/Crumbs', '/nowhere/Crumbs.app/Contents/MacOS/Crumbs'
])('%s is updated by hand', async (path) => {
  expect(await macInstaller(path, remove).advice()).toContain('move Crumbs to Applications')
})

test('Linux and Windows replace only the installed copy', async () => {
  expect(await linuxInstaller(join(dir, 'crumbs/app/crumbs'), remove, dir).advice()).toBe('')
  expect(await linuxInstaller(join(dir, 'elsewhere/crumbs'), remove, dir).advice()).toContain('install.sh')
  const windowsApp = join(dir, 'Crumbs.exe')
  expect(await windowsInstaller(windowsApp).advice()).toContain('Open the download')
  writeFileSync(join(dir, 'Uninstall Crumbs.exe'), '')
  expect(await windowsInstaller(windowsApp).advice()).toBe('')
})
