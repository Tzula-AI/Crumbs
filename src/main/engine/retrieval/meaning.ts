import type { Enricher, QueryVector } from '../ai/enricher'
import type { LocalSearch } from '../local'

export interface Meaning {
  described: QueryVector | null
  look: Float32Array | null
  topic: Float32Array | null
  sound: Float32Array | null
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
    const asksService = !this.local.knowsAllText
    const [described, look, topic, sound, related] = await Promise.all([
      asksService ? this.enricher.queryVector(text, waitMs) : null,
      this.local.meaningOf(text, waitMs),
      this.local.topicOf(text, waitMs),
      this.local.soundOf(text, waitMs),
      asksService && usesRelatedWords ? this.enricher.wordsRelatedTo(text, waitMs) : null
    ])
    return { described, look, topic, sound, related, isPending: false }
  }

  soFar(text: string): Meaning {
    if (text !== this.typed) this.startOver(text)
    const look = this.local.knownMeaningOf(text)
    const topic = this.local.knownTopicOf(text)
    const sound = this.local.knownSoundOf(text)
    const asksService = !this.local.knowsAllText
    const described = asksService ? this.enricher.knownQueryVector(text) : null
    const related = asksService ? this.enricher.knownWordsRelatedTo(text) : null
    if (topic === undefined) this.tellWhenKnown(text, this.local.topicOf(text, Infinity))
    if (sound === undefined) this.tellWhenKnown(text, this.local.soundOf(text, Infinity))
    if (look === undefined) this.tellWhenKnown(text, this.local.meaningOf(text, Infinity))
    if (described === undefined || related === undefined) this.askAfterPause(text)
    const isWaiting = look === undefined || topic === undefined || sound === undefined || described === undefined || related === undefined
    if (isWaiting) this.patience ??= setTimeout(this.arrived, patienceMs)
    return {
      described: described ?? null,
      look: look ?? null,
      topic: topic ?? null,
      sound: sound ?? null,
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
