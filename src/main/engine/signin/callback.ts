import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const unconfirmedSignIn = 'This sign-in could not be confirmed. Try again.'

export class SignInRefused extends Error {}
export class AccessNotGiven extends Error {}

export interface CallbackListener {
  redirectUri: string
  answer: Promise<URLSearchParams>
  close(): void
}

interface CallbackOptions {
  host: '127.0.0.1' | 'localhost'
  state: string
  denialMayOmitState: boolean
}

const callbackPath = '/auth/callback'
const maxPortTries = 5
const pageHeaders = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
  'referrer-policy': 'no-referrer',
  connection: 'close'
}

export async function listenForCallback({
  host,
  state,
  denialMayOmitState
}: CallbackOptions): Promise<CallbackListener> {
  const { promise: answer, resolve, reject } = Promise.withResolvers<URLSearchParams>()
  answer.catch(() => undefined)
  let isAnswered = false
  let port = 0

  const respond: RequestListener = (request, response) => {
    const url = URL.parse(request.url ?? '', `http://${host}`)
    const isCallback =
      request.method === 'GET' && request.headers.host === `${host}:${port}` && url?.pathname === callbackPath
    if (!url || !isCallback || isAnswered) {
      response.writeHead(404, { connection: 'close' }).end()
      return
    }
    isAnswered = true
    const { searchParams } = url
    const states = searchParams.getAll('state')
    const isExpected = states.length === 1 && states[0] === state
    const isDenied = searchParams.has('error') && (isExpected || (denialMayOmitState && !states.length))
    response.on('close', () => {
      if (isDenied && searchParams.get('error') === 'access_denied') {
        reject(new AccessNotGiven('Access was not given. Nothing has changed.'))
      }
      else if (isDenied) reject(new SignInRefused('The sign-in did not work. Try again.'))
      else if (isExpected) resolve(searchParams)
      else reject(new Error(unconfirmedSignIn))
    })
    if (isExpected || isDenied) {
      response.writeHead(200, pageHeaders).end(page('You can close this tab and go back to Crumbs.'))
    } else {
      response.writeHead(400, pageHeaders).end(page(unconfirmedSignIn))
    }
  }

  const servers = await openServers(host, respond)
  port = (servers[0].address() as AddressInfo).port
  return {
    redirectUri: `http://${host}:${port}${callbackPath}`,
    answer,
    close() {
      for (const server of servers) {
        server.close()
        server.closeAllConnections()
      }
    }
  }
}

async function openServers(host: CallbackOptions['host'], respond: RequestListener): Promise<Server[]> {
  for (let attempt = 1; ; attempt++) {
    const first = await listen('127.0.0.1', 0, respond)
    if (host === '127.0.0.1') return [first]
    try {
      return [first, await listen('::1', (first.address() as AddressInfo).port, respond)]
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') return [first]
      first.close()
      if (attempt === maxPortTries) throw error
    }
  }
}

function listen(address: string, port: number, respond: RequestListener): Promise<Server> {
  const { promise, resolve, reject } = Promise.withResolvers<Server>()
  const server = createServer(respond)
  server.once('error', reject)
  server.listen({ host: address, port, exclusive: true }, () => resolve(server))
  return promise
}

function page(text: string): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Crumbs</title>
<style>html{color-scheme:light dark}body{display:grid;place-items:center;min-height:90vh;font:17px system-ui,sans-serif}</style>
<p>${text}</p></html>`
}
