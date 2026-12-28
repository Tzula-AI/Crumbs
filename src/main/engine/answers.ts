const rememberedAnswers = 300
const failureLastsMs = 10_000

interface Remembered<T> {
  answer: Promise<T>
  value?: T
  failedAt?: number
}

export class RecentAnswers<T> {
  private readonly answers = new Map<string, Remembered<T>>()

  known(question: string): T | null | undefined {
    const entry = this.answers.get(question)
    if (entry?.failedAt === undefined) return entry?.value
    return performance.now() - entry.failedAt < failureLastsMs ? null : undefined
  }

  async get(question: string, waitMs: number, ask: () => Promise<T>): Promise<T | null> {
    const { answer } = this.remember(question, ask)
    if (waitMs === Infinity) return answer.catch(() => null)
    const { promise: tooSlow, resolve } = Promise.withResolvers<null>()
    const timer = setTimeout(resolve, waitMs, null)
    const inTime = await Promise.race([answer.catch(() => null), tooSlow])
    clearTimeout(timer)
    return inTime
  }

  private remember(question: string, ask: () => Promise<T>): Remembered<T> {
    const known = this.answers.get(question)
    const entry: Remembered<T> = known && known.failedAt === undefined ? known : { answer: ask() }
    this.answers.delete(question)
    this.answers.set(question, entry)
    if (entry !== known) {
      entry.answer.then(
        (value) => (entry.value = value),
        () => (entry.failedAt = performance.now())
      )
    }
    if (this.answers.size > rememberedAnswers) this.answers.delete(this.answers.keys().next().value!)
    return entry
  }
}
