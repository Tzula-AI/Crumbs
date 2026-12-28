import { Worker } from 'node:worker_threads'
import { scan, type PartsUse, type ScanAnswer, type ScanRequest, type VectorSource } from './scan'

export interface Closest {
  seq: number
  score: number
  partScore: number
  part: number
}

export interface Found {
  closest: Closest[]
  typical: number
  count: number
}

interface Waiting {
  resolve(found: Found): void
  reject(error: Error): void
}

export const nothingFound: Found = { closest: [], typical: 0, count: 0 }

export class Scanner {
  private worker: Worker | null = null
  private lastId = 0
  private isClosed = false
  private readonly waiting = new Map<number, Waiting>()

  constructor(private readonly database: string) {}

  closest(source: VectorSource, space: string, wanted: Float32Array, among: Iterable<number>, parts: PartsUse = 'none'): Promise<Found> {
    const allowed = Int32Array.from(among)
    if (this.isClosed || !allowed.length) return Promise.resolve(nothingFound)
    const { promise, resolve, reject } = Promise.withResolvers<Found>()
    const id = ++this.lastId
    this.waiting.set(id, { resolve, reject })
    this.send({ id, source, space, wanted, allowed, parts })
    return promise
  }

  changed(seq: number): void {
    if (this.worker) this.send({ changed: seq })
  }

  async close(): Promise<void> {
    this.isClosed = true
    for (const { resolve } of this.waiting.values()) resolve(nothingFound)
    this.waiting.clear()
    await this.worker?.terminate()
  }

  private send(request: ScanRequest): void {
    this.worker ??= this.start()
    this.worker.postMessage(request)
  }

  private start(): Worker {
    const worker = new Worker(`(${scan.toString()})()`, { eval: true, workerData: this.database, stderr: true })
    worker.unref()
    worker.on('message', ({ id, seqs, scores, partScores, parts, typical, count }: ScanAnswer) => {
      this.waiting.get(id)?.resolve({ closest: Array.from(seqs, (seq, at) => ({ seq, score: scores[at], partScore: partScores[at], part: parts[at] })), typical, count })
      this.waiting.delete(id)
    })
    worker.on('error', (error: Error) => {
      if (this.worker === worker) this.worker = null
      for (const { reject } of this.waiting.values()) reject(error)
      this.waiting.clear()
    })
    return worker
  }
}
