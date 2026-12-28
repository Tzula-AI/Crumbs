import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

export interface Installer {
  advice(): Promise<string>
  prepare(file: string, version: string): Promise<void>
  finish(): Promise<void>
  cleanUp(): Promise<void>
}

export type Remove = (path: string) => Promise<void>

export type Run = (command: string, args: string[]) => Promise<string>

export const run: Run = async (command, args) => (await promisify(execFile)(command, args)).stdout

export const waitForExit = 'pid=$1; shift; tries=0; while kill -0 "$pid" 2>/dev/null && [ "$tries" -lt 150 ]; do sleep 0.2; tries=$((tries+1)); done'

export async function startAlone(command: string, args: string[]): Promise<void> {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', cwd: homedir() })
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  child.once('spawn', resolve)
  child.once('error', reject)
  await promise
  child.unref()
}

export function byHand(advice: string): Installer {
  const refuse = async () => { throw new Error(advice) }
  return { advice: async () => advice, prepare: refuse, finish: refuse, cleanUp: async () => {} }
}

const installOnLinux = [
  'for open in /proc/self/fd/*; do if [ "${open##*/}" -gt 2 ]; then eval "exec ${open##*/}>&-"; fi; done',
  waitForExit,
  'installer=$1; log=$2; app=$3; shift 3',
  ': > "$log"',
  'for attempt in 1 2 3 4 5 6 7 8 9 10; do bash "$installer" >> "$log" 2>&1 && break; sleep 0.5; done',
  'exec "$app" "$@"'
].join('\n')

export function linuxInstaller(executable: string, remove: Remove, dataHome = process.env['XDG_DATA_HOME'] || join(homedir(), '.local/share')): Installer {
  if (executable !== join(dataHome, 'crumbs/app/crumbs')) return byHand('This copy of Crumbs can not replace itself. Unpack the download and run install.sh in it.')
  let installer = ''
  let log = ''
  return {
    advice: async () => '',
    async prepare(file, version) {
      const folder = join(dirname(file), 'unpacked')
      await remove(folder)
      await mkdir(folder)
      await run('tar', ['-xzf', file, '-C', folder])
      installer = join(folder, `Crumbs-${version}-linux-x64`, 'install.sh')
      log = join(dirname(file), 'install.log')
      await access(installer)
    },
    finish: () => startAlone('bash', ['-c', installOnLinux, 'crumbs-update', String(process.pid), installer, log, executable, ...process.argv.slice(1)]),
    cleanUp: async () => {}
  }
}

export function windowsInstaller(executable: string): Installer {
  if (!existsSync(join(dirname(executable), 'Uninstall Crumbs.exe'))) return byHand('This copy of Crumbs can not replace itself. Open the download to install it.')
  let installer = ''
  return {
    advice: async () => '',
    prepare: async (file) => { installer = file },
    finish: () => startAlone(installer, ['--updated', '/S', '--force-run']),
    cleanUp: async () => {}
  }
}
