import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { pipeline } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { TemporaryError } from '../worker'
import { isPublicAddress } from './address'

export interface Hop {
  status: number
  headers: Headers
  body: AsyncIterable<Uint8Array>
  discard(): void
}

export interface PageNetwork {
  lookup(host: string): Promise<string[]>
  request(url: URL, addresses: string[], headers: Record<string, string>, signal: AbortSignal): Promise<Hop>
}

export interface Resource {
  url: URL
  contentType: string
  bytes: Uint8Array
}

const maxRedirects = 5
const timeoutMs = 10_000
const maxPageBytes = 4 * 1024 * 1024
const maxPictureBytes = 30 * 1024 * 1024
const requestHeaders = {
  'user-agent': 'Magpie/0.1',
  accept: 'text/html,application/xhtml+xml,application/json,image/png,image/jpeg,image/webp,image/gif;q=0.9,*/*;q=0.5',
  'accept-language': 'en,*;q=0.5',
  'accept-encoding': 'gzip, deflate, br'
}

export const directNetwork: PageNetwork = {
  async lookup(host) {
    return (await dnsLookup(host, { all: true, verbatim: true })).map((entry) => entry.address)
  },
  request(url, addresses, headers, signal) {
    const connectOnlyToChecked: LookupFunction = (_host, options, done) => {
      const entries = addresses.map((address) => ({ address, family: isIP(address) }))
      if (options.all) done(null, entries)
      else done(null, entries[0].address, entries[0].family)
    }
    return new Promise((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest
      const outgoing = send(url, { headers, signal, lookup: connectOnlyToChecked, agent: false }, (reply) => {
        const replyHeaders = new Headers()
        for (const name of ['location', 'content-type']) {
          const value = reply.headers[name]
          if (typeof value === 'string') replyHeaders.set(name, value)
        }
        resolve({
          status: reply.statusCode ?? 0,
          headers: replyHeaders,
          body: decompressed(reply),
          discard: () => reply.destroy()
        })
      })
      outgoing.on('error', reject)
      outgoing.end()
    })
  }
}

export function fetchNetwork(fetcher: typeof fetch): PageNetwork {
  return {
    lookup: directNetwork.lookup,
    async request(url, _addresses, headers, signal) {
      const reply = await fetcher(url.href, { headers, signal, redirect: 'manual' })
      return {
        status: reply.status,
        headers: reply.headers,
        body: chunksOf(reply),
        discard: () => void reply.body?.cancel().catch(() => undefined)
      }
    }
  }
}

export async function fetchPublic(network: PageNetwork, address: string | URL, signal: AbortSignal): Promise<Resource> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  let url = new URL(address)
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const addresses = await publicAddresses(network, url, limit)
    const reply = await abortable(network.request(url, addresses, requestHeaders, limit), limit).catch(asTemporary)
    const location = reply.headers.get('location')
    if (reply.status >= 300 && reply.status < 400 && location) {
      reply.discard()
      const next = URL.parse(location, url)
      if (!next) throw new Error('The page sent a broken redirect.')
      url = next
      continue
    }
    if (reply.status < 200 || reply.status >= 300) {
      reply.discard()
      const message = `The page answered with ${reply.status}.`
      throw reply.status === 429 || reply.status >= 500 ? new TemporaryError(message) : new Error(message)
    }
    const contentType = (reply.headers.get('content-type') ?? '').toLowerCase()
    const isPicture = /^(image\/|application\/octet-stream)/.test(contentType)
    const bytes = await readUpTo(reply, isPicture ? maxPictureBytes : maxPageBytes, isPicture, limit)
    return { url, contentType, bytes }
  }
  throw new Error('The page redirected too many times.')
}

async function publicAddresses(network: PageNetwork, url: URL, signal: AbortSignal): Promise<string[]> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only web links can be read.')
  url.username = ''
  url.password = ''
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [host] : await abortable(network.lookup(host), signal).catch(asTemporary)
  if (!addresses.length || !addresses.every(isPublicAddress)) throw new Error('This address is not on the public web.')
  return addresses
}

async function readUpTo(reply: Hop, maxBytes: number, mustBeWhole: boolean, signal: AbortSignal): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  const collect = async () => {
    for await (const chunk of reply.body) {
      chunks.push(chunk)
      size += chunk.byteLength
      if (size > maxBytes) break
    }
  }
  try {
    await abortable(collect(), signal).catch(asTemporary)
  } finally {
    reply.discard()
  }
  if (size > maxBytes && mustBeWhole) throw new Error('The picture is too large.')
  return new Uint8Array(Buffer.concat(chunks).subarray(0, maxBytes))
}

async function* chunksOf(reply: Response): AsyncGenerator<Uint8Array> {
  const reader = reply.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) return
    yield value
  }
}

function decompressed(reply: IncomingMessage): AsyncIterable<Uint8Array> {
  switch ((reply.headers['content-encoding'] ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return pipeline(reply, createGunzip(), () => undefined)
    case 'br':
      return pipeline(reply, createBrotliDecompress(), () => undefined)
    case 'deflate':
      return pipeline(reply, createInflate(), () => undefined)
    default:
      return reply
  }
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new TemporaryError('The page took too long.'))
    if (signal.aborted) stop()
    signal.addEventListener('abort', stop, { once: true })
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

function asTemporary(error: unknown): never {
  throw error instanceof TemporaryError ? error : new TemporaryError('The page could not be reached.')
}
