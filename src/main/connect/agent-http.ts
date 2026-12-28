import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { ACCESS_OFF, errorCodes, failure, LEGACY_VERSIONS, McpServer, MODERN_VERSION, modernVersionOf, type AgentDesk, type Answer } from '../../bridge/mcp'

export const MCP_PATH = '/mcp'

const LARGEST_BODY = 8 * 1024 * 1024
const MOST_SESSIONS = 100
const PORTS_TRIED = 20
const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i

export const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')
export const newToken = () => `crumbs_${randomBytes(32).toString('base64url')}`

export interface AgentHttpOptions {
  desk: AgentDesk
  version: string
  tokenHash(): string
}

export class AddressTaken extends Error {
  constructor() {
    super('Another program is using this address, so agents can not connect here. Close that program, or remove the token to get a new address.')
  }
}

export class AgentHttp {
  private server: Server | null = null
  private port = 0
  private readonly agents = new Map<string, string>()

  constructor(private readonly options: AgentHttpOptions) {}

  async start(wantedPort: number, mayMove: boolean): Promise<number> {
    if (this.server) return this.port
    for (let port = wantedPort; port < wantedPort + (mayMove ? PORTS_TRIED : 1); port++) {
      const server = createServer((request, response) => void this.serve(request, response).catch(() => response.destroy()))
      const isListening = await new Promise<boolean>((done, fail) => {
        server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? done(false) : fail(error)))
        server.listen(port, '127.0.0.1', () => done(true))
      })
      if (!isListening) continue
      this.server = server
      this.port = port
      return port
    }
    throw new AddressTaken()
  }

  stop(): void {
    this.server?.close()
    this.forgetAgents()
    this.server = null
  }

  forgetAgents(): void {
    this.agents.clear()
    this.server?.closeAllConnections()
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const reply = (status: number, answer?: Answer, headers: Record<string, string> = {}) => {
      response.writeHead(status, { ...(answer ? { 'Content-Type': 'application/json' } : {}), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
      response.end(answer && JSON.stringify(answer))
    }
    const refuse = (status: number, message: string, headers?: Record<string, string>) => reply(status, failure(undefined, errorCodes.invalidRequest, message), headers)

    const { origin } = request.headers
    if (origin !== undefined && !LOOPBACK_ORIGIN.test(origin)) return refuse(403, 'Web pages may not use Crumbs.')
    if (URL.parse(request.url ?? '', 'http://127.0.0.1')?.pathname !== MCP_PATH) return reply(404)
    if (!this.isAllowed(request.headers.authorization)) return refuse(401, 'A valid token is needed.', { 'WWW-Authenticate': 'Bearer' })
    if (request.method !== 'POST') return reply(405, undefined, { Allow: 'POST' })
    if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) return refuse(415, 'Send JSON.')
    if ((await this.options.desk.access()) === 'off') return refuse(403, ACCESS_OFF)

    const body = await readBody(request)
    if (body === null) return refuse(413, 'This message is too large.', { Connection: 'close' })
    let message: Record<string, unknown> | null
    try {
      message = JSON.parse(body) as typeof message
    } catch {
      return reply(400, failure(undefined, errorCodes.parse, 'This is not JSON.'))
    }

    const sent = header(request, 'mcp-protocol-version')
    const inBody = modernVersionOf(message)
    const isModern = inBody !== undefined || sent === MODERN_VERSION
    const rawId = message?.['id']
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : undefined
    if (isModern) {
      const mismatch = headerMismatch(request, message, sent, inBody)
      if (mismatch) return reply(400, failure(id, errorCodes.headerMismatch, `Header mismatch: ${mismatch} does not match the body.`))
    } else if (sent && !LEGACY_VERSIONS.includes(sent)) {
      return reply(400, failure(id, errorCodes.unsupportedVersion, 'Unsupported protocol version', { supported: [MODERN_VERSION, ...LEGACY_VERSIONS], requested: sent }))
    }

    const isStarting = !isModern && message?.['method'] === 'initialize'
    const session = isModern || isStarting ? '' : header(request, 'mcp-session-id')
    if (session && !this.agents.has(session)) return reply(404, failure(id, errorCodes.invalidRequest, 'This session has ended.'))
    const server = new McpServer(this.options.desk, { version: this.options.version, announcesChanges: false, agent: this.agents.get(session) })
    const answer = await server.answer(message)
    if (!answer) return reply(202)
    reply(statusOf(answer, isModern), answer, isStarting && answer.result ? { 'Mcp-Session-Id': this.remember(server.agent) } : undefined)
  }

  private remember(agent: string): string {
    const session = randomUUID()
    this.agents.set(session, agent)
    if (this.agents.size > MOST_SESSIONS) this.agents.delete(this.agents.keys().next().value!)
    return session
  }

  private isAllowed(authorization: string | undefined): boolean {
    const wanted = this.options.tokenHash()
    const token = /^Bearer +(\S+)$/i.exec(authorization ?? '')?.[1]
    return !!wanted && !!token && timingSafeEqual(Buffer.from(hashOf(token)), Buffer.from(wanted))
  }
}

const header = (request: IncomingMessage, name: string) => String(request.headers[name] ?? '')

function headerMismatch(request: IncomingMessage, message: Record<string, unknown> | null, version: string, versionInBody: string | undefined): string {
  if (version !== versionInBody) return 'MCP-Protocol-Version'
  if (header(request, 'mcp-method') !== message?.['method']) return 'Mcp-Method'
  if (message['method'] !== 'tools/call') return ''
  const sent = header(request, 'mcp-name')
  const encoded = /^=\?base64\?(.*)\?=$/.exec(sent)?.[1]
  const name = encoded === undefined ? sent : Buffer.from(encoded, 'base64').toString()
  return name === (message['params'] as { name?: unknown }).name ? '' : 'Mcp-Name'
}

function statusOf({ error }: Answer, isModern: boolean): number {
  if (!error) return 200
  if (error.message === ACCESS_OFF) return 403
  if (error.code === errorCodes.invalidRequest || error.code === errorCodes.unsupportedVersion) return 400
  if (!isModern) return 200
  return error.code === errorCodes.unknownMethod ? 404 : error.code === errorCodes.invalidParams ? 400 : 200
}

async function readBody(request: IncomingMessage): Promise<string | null> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length
    if (size > LARGEST_BODY) return null
    parts.push(part)
  }
  return Buffer.concat(parts, size).toString('utf8')
}
