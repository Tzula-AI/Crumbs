export class TemporaryError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs = 0
  ) {
    super(message)
  }
}

interface WorkerOptions {
  concurrency: number
  backoffMs: readonly number[]
  nextSeq(busy: number[]): number | null
  run(seq: number, signal: AbortSignal, isLastTry: boolean): Promise<void>
  giveUp(seq: number, error: unknown): void
}

export class Worker {
  private readonly running = new Map<number, { interruption: AbortController; done: Promise<void> }>()
  private readonly waiting = new Map<number, NodeJS.Timeout>()
  private readonly attempts = new Map<number, number>()
  private isStopped = false

  constructor(private readonly options: WorkerOptions) {}

  wake(): void {
    while (!this.isStopped && this.running.size < this.options.concurrency) {
      const seq = this.options.nextSeq([...this.running.keys(), ...this.waiting.keys()])
      if (seq === null) return
      const interruption = new AbortController()
      this.running.set(seq, { interruption, done: this.attempt(seq, interruption.signal) })
    }
  }

  interrupt(): void {
    for (const { interruption } of this.running.values()) interruption.abort()
    for (const timer of this.waiting.values()) clearTimeout(timer)
    this.waiting.clear()
    this.attempts.clear()
  }

  async stop(): Promise<void> {
    this.isStopped = true
    this.interrupt()
    await Promise.all([...this.running.values()].map(({ done }) => done))
  }

  private async attempt(seq: number, signal: AbortSignal): Promise<void> {
    await null
    try {
      const isLastTry = (this.attempts.get(seq) ?? 0) >= this.options.backoffMs.length
      await this.options.run(seq, signal, isLastTry)
      this.attempts.delete(seq)
    } catch (error) {
      if (!signal.aborted) this.handleFailure(seq, error)
    } finally {
      this.running.delete(seq)
      this.wake()
    }
  }

  private handleFailure(seq: number, error: unknown): void {
    const attempt = this.attempts.get(seq) ?? 0
    if (!(error instanceof TemporaryError) || attempt >= this.options.backoffMs.length) {
      this.attempts.delete(seq)
      this.options.giveUp(seq, error)
      return
    }
    this.attempts.set(seq, attempt + 1)
    const timer = setTimeout(
      () => {
        this.waiting.delete(seq)
        this.wake()
      },
      Math.max(error.retryAfterMs, this.options.backoffMs[attempt])
    )
    this.waiting.set(seq, timer)
  }
}
