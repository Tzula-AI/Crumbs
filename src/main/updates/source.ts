import { Unfixable } from '../local/download'

export const RELEASES_REPO = 'Tzula-AI/crumbs'
const MOST_REDIRECTS = 5

export interface Source {
  api: string
  allows(address: URL): boolean
}

export const github: Source = {
  api: 'https://api.github.com',
  allows: ({ protocol, hostname, port, username }) =>
    protocol === 'https:' && !port && !username && (hostname === 'github.com' || hostname === 'api.github.com' || hostname.endsWith('.githubusercontent.com'))
}

export type RequestOnce = (address: string, init: RequestInit) => Promise<Response>

export function fetchFrom(source: Source, requestOnce: RequestOnce): typeof fetch {
  return async (first, init = {}) => {
    let address = String(first)
    for (let redirects = 0; redirects <= MOST_REDIRECTS; redirects++) {
      if (!URL.canParse(address) || !source.allows(new URL(address))) break
      const reply = await requestOnce(address, init)
      const next = reply.status >= 300 && reply.status < 400 && reply.headers.get('location')
      if (!next) return reply
      address = URL.canParse(next, address) ? new URL(next, address).href : ''
    }
    throw new Unfixable('The download led to an address that is not GitHub, so it was refused.')
  }
}
