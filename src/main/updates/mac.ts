import { constants } from 'node:fs'
import { access, mkdir, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { byHand, run as runCommand, startAlone, waitForExit, type Installer, type Remove, type Run } from './install'

const BUNDLE_ID = 'ai.tzula.crumbs'
const QUARANTINE = 'com.apple.quarantine'
const advice = 'Crumbs can not replace itself in this folder. Open the download, then move Crumbs to Applications.'

const OPEN = '/usr/bin/open'
const PAUSES = ['1', '2', '3', '5', '8']

export const openOnMac = [
  waitForExit,
  'app=$1; old=$2; open=$3; shift 3',
  'for pause in "$@"; do',
  '  opened=; "$open" "$app" && opened=yes',
  '  sleep "$pause"',
  '  [ -d "$old" ] || exit 0',
  'done',
  '[ -z "$opened" ] || exit 0',
  'mv "$app" "$old.refused" || exit 1',
  'mv "$old" "$app" || mv "$old.refused" "$app"',
  '"$open" "$app"'
].join('\n')

export async function swapFolders(current: string, next: string, old: string): Promise<void> {
  await rename(current, old)
  try {
    await rename(next, current)
  } catch (error) {
    await rename(old, current)
    throw error
  }
}

export function macInstaller(executable: string, remove: Remove, run: Run = runCommand, startLater: typeof startAlone = startAlone): Installer {
  const bundle = executable.replace(/\/Contents\/MacOS\/[^/]+$/, '')
  if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) return byHand(advice)
  const work = join(dirname(bundle), '.crumbs-update')
  const next = join(work, 'Crumbs.app')
  const old = join(work, 'old.app')
  const cleanUp = () => remove(work)
  return {
    advice: () => Promise.all([dirname(bundle), bundle].map((path) => access(path, constants.W_OK))).then(() => '', () => advice),
    async prepare(file, version) {
      await cleanUp()
      try {
        await mkdir(work)
        await run('/usr/bin/ditto', ['-x', '-k', file, work])
        const read = async (key: string) => (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(next, 'Contents/Info.plist')])).trim()
        if ((await read('CFBundleIdentifier')) !== BUNDLE_ID || (await read('CFBundleShortVersionString')) !== version) throw new Error('The download is not the expected version of Crumbs.')
        const isQuarantined = await run('/usr/bin/xattr', ['-p', QUARANTINE, next]).then(() => true, () => false)
        if (isQuarantined) await run('/usr/bin/xattr', ['-dr', QUARANTINE, next])
      } catch (error) {
        await cleanUp()
        throw error
      }
    },
    async finish() {
      await swapFolders(bundle, next, old)
      try {
        await startLater('/bin/sh', ['-c', openOnMac, 'crumbs-update', String(process.pid), bundle, old, OPEN, ...PAUSES])
      } catch (error) {
        await rename(bundle, next)
        await rename(old, bundle)
        throw error
      }
    },
    cleanUp
  }
}
