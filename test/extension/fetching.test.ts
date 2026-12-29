import { afterEach, expect, test, vi } from 'vitest'
import { joinedPieces, watchedFetch } from '../../extension/src/streams/fetching'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('an answer that goes silent halfway ends with an error instead of waiting for ever', async () => {
  vi.useFakeTimers()
  const cancelled = vi.fn()
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array(3)), cancel: cancelled })))
  const reader = (await watchedFetch('https://a.example/1.ts')).body!.getReader()
  expect((await reader.read()).value).toHaveLength(3)
  const next = expect(reader.read()).rejects.toThrow('silent')
  await vi.advanceTimersByTimeAsync(15_000)
  await next
  expect(cancelled).toHaveBeenCalled()
})

test('a site that never answers is asked again a few times, then given up', async () => {
  vi.useFakeTimers()
  const asked = vi.fn((_: unknown, { signal }: RequestInit) => new Promise((_done, fail) => signal!.addEventListener('abort', () => fail(signal!.reason as Error))))
  vi.stubGlobal('fetch', asked)
  const answer = expect(watchedFetch('https://a.example/1.ts')).rejects.toThrow('silent')
  await vi.advanceTimersByTimeAsync(80_000)
  await answer
  expect(asked).toHaveBeenCalledTimes(5)
})

test('pieces come in order, a busy site is asked again, and a missing piece is an error', async () => {
  let refusals = 2
  vi.stubGlobal('fetch', async (address: string) => {
    if (address.endsWith('/2') && refusals-- > 0) return new Response(null, { status: 503 })
    return address.endsWith('/9') ? new Response(null, { status: 404 }) : new Response(address.at(-1))
  })
  const { signal } = new AbortController()
  const pieces = (...names: number[]) => new Response(joinedPieces(names.map((name) => ({ address: `https://a.example/${name}` })), signal)).text()
  expect(await pieces(1, 2, 3, 4)).toBe('1234')
  await expect(pieces(1, 9)).rejects.toThrow('did not give every part')
})
