const rememberedAnswers = 300

export class RecentAnswers<T> {
  private readonly answers = new Map<string, Promise<T>>()

  async get(question: string, waitMs: number, ask: () => Promise<T>): Promise<T | null> {
    const known = this.answers.get(question)
    const answer = known ?? ask()
    this.answers.delete(question)
    this.answers.set(question, answer)
    if (!known) answer.catch(() => this.answers.delete(question))
    if (this.answers.size > rememberedAnswers) this.answers.delete(this.answers.keys().next().value!)

    let timer: NodeJS.Timeout | undefined
    const { promise: tooSlow, resolve } = Promise.withResolvers<null>()
    timer = setTimeout(resolve, waitMs, null)
    const inTime = await Promise.race([answer.catch(() => null), tooSlow])
    clearTimeout(timer)
    return inTime
  }
}
