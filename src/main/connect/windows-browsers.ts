import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { HOST_NAME } from '@shared/bridge'
import type { ExtensionKind } from '@shared/types'

const REGISTRY_BRANCHES: Record<ExtensionKind, string[]> = {
  chromium: ['Google\\Chrome', 'Chromium', 'BraveSoftware\\Brave-Browser', 'Microsoft\\Edge', 'Vivaldi', 'Thorium'],
  firefox: ['Mozilla']
}
export const registryKeys = Object.entries(REGISTRY_BRANCHES).flatMap(([kind, branches]) =>
  branches.map((branch) => ({ kind: kind as ExtensionKind, key: `HKCU\\Software\\${branch}\\NativeMessagingHosts\\${HOST_NAME}` })))
const reg = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe')

export const pipeFor = (dir: string) => `\\\\.\\pipe\\crumbs-${createHash('sha256').update(dir.toLowerCase()).digest('hex').slice(0, 32)}`

export function addHostToRegistry(manifests: Record<ExtensionKind, string>): void {
  for (const { kind, key } of registryKeys) execFileSync(reg, ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifests[kind], '/f'], { windowsHide: true, stdio: 'ignore' })
}

export function removeHostFromRegistry(): void {
  for (const { key } of registryKeys) {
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
