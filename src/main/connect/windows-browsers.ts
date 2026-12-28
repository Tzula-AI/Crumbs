import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HOST_NAME } from '@shared/bridge'

const REGISTRY_BRANCHES = ['Google\\Chrome', 'Chromium', 'BraveSoftware\\Brave-Browser', 'Microsoft\\Edge', 'Vivaldi']
const registryKeys = REGISTRY_BRANCHES.map((branch) => `HKCU\\Software\\${branch}\\NativeMessagingHosts\\${HOST_NAME}`)
const reg = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe')

export const localAppData = () => process.env['LOCALAPPDATA'] || join(homedir(), 'AppData', 'Local')

export const pipeFor = (dir: string) => `\\\\.\\pipe\\crumbs-${createHash('sha256').update(dir.toLowerCase()).digest('hex').slice(0, 32)}`

export function addHostToRegistry(manifestPath: string): void {
  for (const key of registryKeys) execFileSync(reg, ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], { windowsHide: true, stdio: 'ignore' })
}

export function removeHostFromRegistry(): void {
  for (const key of registryKeys) {
    try {
      execFileSync(reg, ['delete', key, '/f'], { windowsHide: true, stdio: 'ignore' })
    } catch {
      continue
    }
  }
}

export function windowsLauncher(runtime: string, script: string, version: string): string {
  return [
    '@echo off', 'setlocal', 'chcp 65001 >nul', 'set "ELECTRON_RUN_AS_NODE=1"', 'set "CRUMBS_BRIDGE=%~dp0."', `set "CRUMBS_VERSION=${version}"`,
    `"${runtime.replaceAll('%', '%%')}" "%~dp0${script}" %*`, ''
  ].join('\r\n')
}
