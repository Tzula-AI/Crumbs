export interface Piece {
  address: string
  range?: { from: number; to: number }
}

const TRIES = 5
const FIRST_WAIT_MS = 400
const PIECE_DEADLINE_MS = 60_000
const SILENT_MS = 15_000
const AHEAD = 3
const LARGEST_LIST_BYTES = 8 * 1024 * 1024

export const waitBefore = (attempt: number) => (attempt < TRIES ? FIRST_WAIT_MS * 2 ** (attempt - 1) : null)

const pause = (ms: number, signal?: AbortSignal | null) => new Promise<void>((done, fail) => {
  const timer = setTimeout(done, ms)
  signal?.addEventListener('abort', () => (clearTimeout(timer), fail(signal.reason as Error)), { once: true })
})

async function steadyFetch(address: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    init.signal?.throwIfAborted()
    const response = await fetch(address, { ...init, credentials: 'include' }).catch(() => null)
    init.signal?.throwIfAborted()
    if (response && response.status !== 408 && response.status !== 429 && response.status < 500) return response
    const wait = waitBefore(attempt)
    if (wait === null) throw new Error('The site stopped answering, so this was not saved.')
    await response?.body?.cancel()
    await pause(wait, init.signal)
  }
}

async function inTime<T>(work: Promise<T>, giveUp: () => void): Promise<T> {
  const { promise: late, reject } = Promise.withResolvers<never>()
  const timer = setTimeout(() => {
    reject(new Error('The site went silent.'))
    giveUp()
  }, SILENT_MS)
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

async function answerInTime(address: string | URL | Request, init: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const silent = new AbortController()
    const signal = init.signal ? AbortSignal.any([init.signal, silent.signal]) : silent.signal
    try {
      return await inTime(steadyFetch(address, { ...init, signal }), () => silent.abort())
    } catch (error) {
      if (init.signal?.aborted || !silent.signal.aborted || waitBefore(attempt) === null) throw error
    }
  }
}

export async function watchedFetch(address: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const response = await answerInTime(address, init)
  if (!response.body) return response
  const reader = response.body.getReader()
  const watched = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await inTime(reader.read(), () => void reader.cancel().catch(() => {}))
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason)
  }, { highWaterMark: 0 })
  return Object.defineProperty(response, 'body', { value: watched })
}

async function readPiece({ address, range }: Piece, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  for (let attempt = 1; ; attempt++) {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(PIECE_DEADLINE_MS)])
    const response = await steadyFetch(address, { signal: deadline, ...(range && { headers: { Range: `bytes=${range.from}-${range.to}` } }) })
    if (!response.ok) throw new Error('The site did not give every part of this, so it was not saved.')
    try {
      const bytes = new Uint8Array(await response.arrayBuffer())
      return range && response.status === 200 ? bytes.slice(range.from, range.to + 1) : bytes
    } catch (error) {
      const wait = waitBefore(attempt)
      if (signal.aborted || wait === null) throw error
      await pause(wait, signal)
    }
  }
}

export function joinedPieces(pieces: Piece[], signal: AbortSignal): ReadableStream<Uint8Array> {
  const coming: Promise<Uint8Array>[] = []
  let next = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (coming.length < AHEAD && next < pieces.length) {
        const piece = readPiece(pieces[next++], signal)
        piece.catch(() => {})
        coming.push(piece)
      }
      const first = coming.shift()
      if (first) controller.enqueue(await first)
      else controller.close()
    }
  }, { highWaterMark: 0 })
}

export async function readText(address: string, signal: AbortSignal): Promise<{ text: string; address: string } | null> {
  const response = await fetch(address, { credentials: 'include', signal }).catch(() => null)
  if (!response?.ok || Number(response.headers.get('content-length') ?? 0) > LARGEST_LIST_BYTES) {
    await response?.body?.cancel()
    return null
  }
  return { text: await response.text(), address: response.url || address }
}
