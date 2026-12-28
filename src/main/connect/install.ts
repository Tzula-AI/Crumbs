import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { EXTENSION_ID, HOST_NAME, type BridgePlace } from '@shared/bridge'

export interface InstallOptions {
  dir: string
  builtBridge: string
  builtExtension: string
  extensionFolder: string
  version: string
  runtime: string
  open: BridgePlace['open']
  configHome?: string
}

const BROWSER_FOLDERS: Record<string, { linux: string; darwin: string }> = {
  'Google Chrome': { linux: 'google-chrome', darwin: 'Google/Chrome' },
  Chromium: { linux: 'chromium', darwin: 'Chromium' },
  Brave: { linux: 'BraveSoftware/Brave-Browser', darwin: 'BraveSoftware/Brave-Browser' },
  'Microsoft Edge': { linux: 'microsoft-edge', darwin: 'Microsoft Edge' },
  Vivaldi: { linux: 'vivaldi', darwin: 'Vivaldi' }
}

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
const defaultConfigHome = () =>
  process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config')

export class Installation {
  private isExtensionOn = false

  constructor(private readonly options: InstallOptions) {
    mkdirSync(options.dir, { recursive: true, mode: 0o700 })
    chmodSync(options.dir, 0o700)
  }

  get socket(): string {
    return join(this.options.dir, 'app.sock')
  }

  get agentCommand(): string {
    return join(this.options.dir, 'crumbs-agent')
  }

  browsersFound(): string[] {
    return this.browsers().map(({ name }) => name)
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
    const { builtExtension, extensionFolder, dir } = this.options
    copyFolder(builtExtension, extensionFolder)
    const manifest = JSON.stringify({
      name: HOST_NAME, description: 'Connects the browser to Crumbs', path: join(dir, 'crumbs-host'), type: 'stdio',
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`]
    }, null, 2)
    for (const { folder } of this.browsers()) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, `${HOST_NAME}.json`), manifest)
    }
  }

  removeExtension(): void {
    this.isExtensionOn = false
    this.writePlace()
    for (const { folder } of this.browsers()) rmSync(join(folder, `${HOST_NAME}.json`), { force: true })
  }

  private writePlace(): void {
    const { dir, open } = this.options
    const path = join(dir, 'place.json')
    writeFileSync(`${path}.new`, JSON.stringify({ socket: this.socket, isExtensionOn: this.isExtensionOn, open } satisfies BridgePlace), { mode: 0o600 })
    renameSync(`${path}.new`, path)
  }

  private browsers(): { name: string; folder: string }[] {
    const system = process.platform === 'darwin' ? 'darwin' : 'linux'
    const home = this.options.configHome ?? defaultConfigHome()
    return Object.entries(BROWSER_FOLDERS)
      .map(([name, folders]) => ({ name, profile: join(home, folders[system]) }))
      .filter(({ profile }) => existsSync(profile))
      .map(({ name, profile }) => ({ name, folder: join(profile, 'NativeMessagingHosts') }))
  }

  private writeLauncher(name: string, script: string): void {
    const { dir, runtime, version } = this.options
    const path = join(dir, name)
    writeFileSync(path, [
      '#!/bin/sh', 'export ELECTRON_RUN_AS_NODE=1', `export CRUMBS_BRIDGE=${quoted(dir)}`, `export CRUMBS_VERSION=${quoted(version)}`,
      `exec ${quoted(runtime)} ${quoted(join(dir, script))} "$@"`, ''
    ].join('\n'), { mode: 0o700 })
    chmodSync(path, 0o700)
  }
}

function copyFolder(from: string, to: string): void {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyFolder(join(from, entry.name), join(to, entry.name))
    else writeFileSync(join(to, entry.name), readFileSync(join(from, entry.name)))
  }
}
