import { join } from 'node:path'
import type { Hello, Line } from '@shared/bridge'
import type { AgentConnection, ExtensionStatus, Item, SaveInput } from '@shared/types'
import { ACCESS_OFF } from '../../bridge/mcp'
import type { AgentAccess } from '../../bridge/tools'
import { LibraryDesk, type DeskOptions } from './agent-desk'
import { AddressTaken, AgentHttp, hashOf, MCP_PATH, newToken } from './agent-http'
import { Browsers, type BrowserActions } from './browsers'
import { Installation, type InstallOptions } from './install'
import type { Guest } from './guest-line'
import { SafariLink } from './safari'
import { BridgeServer } from './server'
import { ConnectStore } from './store'
import { emptyIncoming } from './uploads'

export interface ConnectOptions extends Omit<InstallOptions, 'dir' | 'extensionFolder'> {
  userData: string
  builtSafariExtension: string
  hasSafari: boolean
  engine: DeskOptions['engine']
  actions: BrowserActions
  saveForAgent(input: SaveInput): Promise<Item>
  smallPicture: DeskOptions['smallPicture']
  extensionChanged(status: ExtensionStatus): void
}

const isSupported = ['linux', 'darwin', 'win32'].includes(process.platform)
const isWindows = process.platform === 'win32'
const inShell = (path: string) => isWindows ? `cmd /c "${path}"` : (/^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`)

export class Connect {
  readonly browsers: Browsers
  private readonly store: ConnectStore
  private readonly installation: Installation
  private readonly server: BridgeServer
  private readonly safari: SafariLink | null
  private readonly http: AgentHttp
  private readonly desk: LibraryDesk
  private readonly extensionFolder: string
  private readonly leaveExtension = new Set<() => void>()
  private readonly agentLines = new Set<Line>()
  private access: AgentAccess = 'off'
  private httpProblem = ''

  constructor(options: ConnectOptions) {
    const { userData, engine, actions } = options
    const dir = join(userData, 'bridge')
    this.extensionFolder = join(userData, 'browser-extension')
    this.store = new ConnectStore(join(userData, 'connect.json'))
    this.installation = new Installation({ ...options, dir, extensionFolder: this.extensionFolder })
    const incoming = join(dir, 'incoming')
    emptyIncoming(incoming)
    this.browsers = new Browsers(actions, incoming, () => options.extensionChanged(this.extensionStatus()))
    this.desk = new LibraryDesk({ engine, save: options.saveForAgent, smallPicture: options.smallPicture })
    this.server = new BridgeServer(this.installation.socket, (hello, leave) => this.welcome(hello, leave))
    this.safari = options.hasSafari ? new SafariLink({
      builtExtension: options.builtSafariExtension, folder: join(userData, 'safari-extension'), store: this.store, welcome: (hello, leave) => this.welcome(hello, leave)
    }) : null
    this.http = new AgentHttp({ desk: this.desk, version: options.version, tokenHash: () => this.store.current.tokenHash })
  }

  async start(): Promise<void> {
    if (!isSupported) return
    this.access = await this.desk.access()
    if (this.store.current.isExtensionOn) {
      this.installation.addExtension()
      await this.safari?.turnOn()
    } else if (this.access !== 'off') this.installation.refreshBridge()
    await this.server.start()
    this.installation.announceOpen()
    await this.followHttp()
  }

  stop(): void {
    this.server.stop()
    this.safari?.stop()
    this.http.stop()
  }

  extensionStatus(): ExtensionStatus {
    const { isExtensionOn } = this.store.current
    return {
      isOn: isExtensionOn, isSupported, folder: isExtensionOn ? this.extensionFolder : '', safariFolder: this.safari?.folder ?? '',
      browsersFound: isSupported ? [...this.installation.browsersFound(), ...(this.safari ? ['Safari'] : [])] : [], connected: this.browsers.connected
    }
  }

  async setExtensionOn(isOn: boolean): Promise<ExtensionStatus> {
    if (!isSupported) throw new Error('The browser extension works on Mac, Windows and Linux.')
    if (isOn) this.installation.addExtension()
    else this.installation.removeExtension()
    if (isOn) await this.safari?.turnOn()
    else await this.safari?.turnOff()
    await this.store.change({ isExtensionOn: isOn })
    if (!isOn) for (const leave of this.leaveExtension) leave()
    return this.extensionStatus()
  }

  agentConnection(): AgentConnection {
    const { agentCommand: command } = this.installation
    const { isHttpOn, httpPort, tokenHash } = this.store.current
    return {
      claudeCommand: `claude mcp add --scope user crumbs -- ${inShell(command)}`,
      codexCommand: `codex mcp add crumbs -- ${inShell(command)}`,
      config: JSON.stringify({ mcpServers: { crumbs: isWindows ? { command: 'cmd', args: ['/c', command] } : { command, args: [] } } }, null, 2),
      http: { isOn: isHttpOn, address: `http://127.0.0.1:${httpPort}${MCP_PATH}`, hasToken: tokenHash !== '', problem: this.httpProblem }
    }
  }

  async setAgentHttpOn(isOn: boolean): Promise<AgentConnection> {
    if (isOn && this.access === 'off') throw new Error('Let agents use Crumbs first.')
    await this.store.change({ isHttpOn: isOn })
    await this.followHttp()
    return this.agentConnection()
  }

  async makeAgentToken(): Promise<string> {
    const token = newToken()
    await this.store.change({ tokenHash: hashOf(token) })
    this.http.forgetAgents()
    return token
  }

  async revokeAgentToken(): Promise<AgentConnection> {
    await this.store.change({ tokenHash: '' })
    this.http.forgetAgents()
    await this.followHttp()
    return this.agentConnection()
  }

  async accessChanged(access: AgentAccess): Promise<void> {
    if (!isSupported || access === this.access) return
    this.access = access
    if (access !== 'off') this.installation.refreshBridge()
    for (const line of this.agentLines) line.tell('access', access)
    await this.followHttp()
  }

  private async followHttp(): Promise<void> {
    const { isHttpOn, httpPort, tokenHash } = this.store.current
    this.httpProblem = ''
    if (!isHttpOn || this.access === 'off') return this.http.stop()
    try {
      const port = await this.http.start(httpPort, !tokenHash)
      if (port !== httpPort) await this.store.change({ httpPort: port })
    } catch (error) {
      if (!(error instanceof AddressTaken)) throw error
      this.httpProblem = error.message
    }
  }

  private welcome(hello: Hello, leave: () => void): Guest {
    return hello.role === 'extension' ? this.welcomeExtension(hello, leave) : this.welcomeAgent()
  }

  private welcomeExtension(hello: Extract<Hello, { role: 'extension' }>, leave: () => void): Guest {
    if (!this.store.current.isExtensionOn) {
      setImmediate(leave)
      throw new Error('The browser extension is turned off in Crumbs.')
    }
    this.leaveExtension.add(leave)
    const guest = this.browsers.welcome(hello)
    return {
      ...guest,
      left: () => {
        this.leaveExtension.delete(leave)
        guest.left?.()
      }
    }
  }

  private welcomeAgent(): Guest {
    let agentLine: Line | undefined
    return {
      greeting: this.access,
      handlers: {
        call: ({ tool, args, agent }: { tool: string; args: Record<string, unknown>; agent: string }) => {
          if (this.access === 'off') throw new Error(ACCESS_OFF)
          return this.desk.call(tool, args, agent)
        }
      },
      joined: (line) => {
        agentLine = line
        this.agentLines.add(line)
      },
      left: () => {
        if (agentLine) this.agentLines.delete(agentLine)
      }
    }
  }
}
