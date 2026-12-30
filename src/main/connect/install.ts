import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { EXTENSION_ID, FIREFOX_ID, HOST_NAME, type BridgePlace } from '@shared/bridge'
import type { BrowserFound, HostKind } from '@shared/types'
import { homesOf, KnownBrowsers, type Homes } from './known-browsers'
import { addHostToRegistry, pipeFor, removeHostFromRegistry, windowsLauncher } from './windows-browsers'

export interface InstallOptions {
  dir: string
  builtBridge: string
  builtExtension: string
  builtFirefox: string
  extensionFolder: string
  version: string
  runtime: string
  open: BridgePlace['open']
  homes?: Homes
}

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
const isWindows = process.platform === 'win32'
const system = isWindows ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux'
const HOST_FILE = `${HOST_NAME}.json`
const FIREFOX_FILE = 'crumbs.xpi'
const SIGNED_FIREFOX_FILE = 'crumbs-signed.xpi'
const launcherName = (name: string) => (isWindows ? `${name}.cmd` : name)

export class Installation {
  private isExtensionOn = false
  private agent?: BridgePlace['agent']
  private readonly known: KnownBrowsers

  constructor(private readonly options: InstallOptions) {
    this.known = new KnownBrowsers(system, options.homes ?? homesOf(system))
    mkdirSync(options.dir, { recursive: true, mode: 0o700 })
    chmodSync(options.dir, 0o700)
  }

  get socket(): string {
    return isWindows ? pipeFor(this.options.dir) : join(this.options.dir, 'app.sock')
  }

  get agentCommand(): string {
    return join(this.options.dir, launcherName('crumbs-agent'))
  }

  browsersFound(): BrowserFound[] {
    return this.known.found().map(({ hostFolders: _hosts, ...browser }) => {
      const isLasting = browser.kind !== 'firefox' || this.isFirefoxSigned
      return { ...browser, isLasting, address: isLasting && browser.kind === 'firefox' ? 'about:addons' : browser.address }
    })
  }

  pathFor(kind: HostKind): string {
    const { extensionFolder } = this.options
    return kind === 'firefox' ? join(`${extensionFolder}-firefox`, FIREFOX_FILE) : extensionFolder
  }

  refreshBridge(): void {
    const { dir, builtBridge } = this.options
    for (const script of ['host.cjs', 'agent.cjs']) writeFileSync(join(dir, script), readFileSync(join(builtBridge, script)))
    this.writePlace()
    this.writeLauncher('crumbs-host', 'host.cjs')
    this.writeLauncher('crumbs-agent', 'agent.cjs')
  }

  addExtension(): void {
    this.isExtensionOn = true
    this.refreshBridge()
    copyFolder(this.options.builtExtension, this.pathFor('chromium'))
    this.copyFirefoxFile()
    if (isWindows) return this.registerOnWindows()
    for (const { kind, hostFolders } of this.known.found()) {
      for (const folder of hostFolders) {
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, HOST_FILE), this.hostManifest(kind))
      }
    }
  }

  removeExtension(): void {
    this.isExtensionOn = false
    this.writePlace()
    if (isWindows) return removeHostFromRegistry()
    for (const folder of this.known.everyHostFolder()) rmSync(join(folder, HOST_FILE), { force: true })
  }

  announceOpen(agent: BridgePlace['agent']): void {
    this.agent = agent
    this.writePlace()
  }

  private writePlace(): void {
    const { dir, open } = this.options
    const path = join(dir, 'place.json')
    writeFileSync(`${path}.new`, JSON.stringify({ socket: this.socket, isExtensionOn: this.isExtensionOn, agent: this.agent, open } satisfies BridgePlace), { mode: 0o600 })
    renameSync(`${path}.new`, path)
  }

  private get isFirefoxSigned(): boolean {
    return existsSync(join(this.options.builtFirefox, SIGNED_FIREFOX_FILE))
  }

  private copyFirefoxFile(): void {
    const file = this.pathFor('firefox')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, readFileSync(join(this.options.builtFirefox, this.isFirefoxSigned ? SIGNED_FIREFOX_FILE : FIREFOX_FILE)))
  }

  private registerOnWindows(): void {
    const files = Object.fromEntries((['chromium', 'firefox'] as const).map((kind) => {
      const folder = join(this.options.dir, kind)
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, HOST_FILE), this.hostManifest(kind))
      return [kind, join(folder, HOST_FILE)]
    })) as Record<HostKind, string>
    addHostToRegistry(files)
  }

  private hostManifest(kind: HostKind): string {
    return JSON.stringify({
      name: HOST_NAME, description: 'Connects the browser to Crumbs', path: join(this.options.dir, launcherName('crumbs-host')), type: 'stdio',
      ...(kind === 'firefox' ? { allowed_extensions: [FIREFOX_ID] } : { allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] })
    }, null, 2)
  }

  private writeLauncher(name: string, script: string): void {
    const { dir, runtime, version } = this.options
    const path = join(dir, launcherName(name))
    if (isWindows) return writeFileSync(path, windowsLauncher(runtime, script, version))
    writeFileSync(path, [
      '#!/bin/sh', 'export ELECTRON_RUN_AS_NODE=1', `export CRUMBS_BRIDGE=${quoted(dir)}`, `export CRUMBS_VERSION=${quoted(version)}`,
      `exec ${quoted(runtime)} ${quoted(join(dir, script))} "$@"`, ''
    ].join('\n'), { mode: 0o700 })
    chmodSync(path, 0o700)
  }
}

export function copyFolder(from: string, to: string): void {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyFolder(join(from, entry.name), join(to, entry.name))
    else writeFileSync(join(to, entry.name), readFileSync(join(from, entry.name)))
  }
}
