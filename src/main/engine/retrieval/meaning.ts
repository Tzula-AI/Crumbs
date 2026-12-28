import type { Enricher, QueryVector } from '../ai/enricher'
import type { LocalSearch } from '../local'

export interface Meaning {
  described: QueryVector | null
  look: Float32Array | null
  related: string[] | null
  isPending: boolean
}

const typingPauseMs = 400
const patienceMs = 2000

export class Meanings {
  private typed = ''
  private typedAt = 0
  private pause: NodeJS.Timeout | null = null
  private patience: NodeJS.Timeout | undefined

  constructor(
    private readonly enricher: Enricher,
    private readonly local: LocalSearch,
    private readonly arrived: () => void
  ) {}

  async within(waitMs: number, text: string, usesRelatedWords: boolean): Promise<Meaning> {
    const [described, look, related] = await Promise.all([
      this.enricher.queryVector(text, waitMs),
      this.local.meaningOf(text, waitMs),
      usesRelatedWords ? this.enricher.wordsRelatedTo(text, waitMs) : null
    ])
    return { described, look, related, isPending: false }
  }

  soFar(text: string): Meaning {
    if (text !== this.typed) this.startOver(text)
    const look = this.local.knownMeaningOf(text)
    const described = this.enricher.knownQueryVector(text)
    const related = this.enricher.knownWordsRelatedTo(text)
    if (look === undefined) this.tellWhenKnown(text, this.local.meaningOf(text, Infinity))
    if (described === undefined || related === undefined) this.askAfterPause(text)
    const isWaiting = look === undefined || described === undefined || related === undefined
    if (isWaiting) this.patience ??= setTimeout(this.arrived, patienceMs)
    return {
      described: described ?? null,
      look: look ?? null,
      related: related ?? null,
      isPending: isWaiting && performance.now() - this.typedAt < patienceMs
    }
  }

  stop(): void {
    clearTimeout(this.pause ?? undefined)
    clearTimeout(this.patience)
  }

  private startOver(text: string): void {
    this.stop()
    this.typed = text
    this.typedAt = performance.now()
    this.pause = null
    this.patience = undefined
  }

  private askAfterPause(text: string): void {
    this.pause ??= setTimeout(() => {
      this.tellWhenKnown(text, this.enricher.queryVector(text, Infinity))
      this.tellWhenKnown(text, this.enricher.wordsRelatedTo(text, Infinity))
    }, typingPauseMs)
  }

  private tellWhenKnown(text: string, answer: Promise<unknown>): void {
    void answer.then(() => {
      if (text === this.typed) this.arrived()
    })
  }
}
