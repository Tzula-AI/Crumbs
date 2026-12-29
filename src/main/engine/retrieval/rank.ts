import type { MatchReason } from '@shared/types'
import type { Found } from '../indexing/scanner'
import type { Tuning } from './tuning'

export interface Sources {
  strict: Scored[]
  loose: Scored[]
  topic: Found
  look: Found
  sound: Found
  described: Found
  related: number[]
  colour: number[] | null
  hasText: boolean
  isUnderstood: boolean
  isPending: boolean
}

export interface Scored {
  seq: number
  score: number
}

export interface Ranked {
  order: number[]
  reasons: Map<number, MatchReason['by'][]>
}

const minDescribedScore = 0.24
const describedWeight = 0.7
const colourWeight = 0.4
const evenWeakOnes = 0.001
const itemsToTrustTypical = 50

export function rank(sources: Sources, tuning: Tuning, mostPerSource: number | null): Ranked {
  const isQuestion = mostPerSource !== null
  const { strict, loose, topic, look, sound, described, related, colour, hasText, isUnderstood, isPending } = sources
  const strengths = new Map<number, number>()
  const reasons = new Map<number, MatchReason['by'][]>()
  const inColour = colour && new Set(colour)
  const add = (by: MatchReason['by'], seq: number, strength: number) => {
    if (inColour && !inColour.has(seq)) return
    strengths.set(seq, (strengths.get(seq) ?? 0) + strength)
    const known = reasons.get(seq)
    if (known) known.push(by)
    else reasons.set(seq, [by])
  }
  const addAbove = (by: MatchReason['by'], scored: readonly Scored[], floor: number, span: number, reach: number, weight: number) => {
    const least = Math.max(floor, (scored[0]?.score ?? 0) * reach)
    for (const { seq, score } of isQuestion ? scored.slice(0, mostPerSource) : scored) {
      if (score < least && !isQuestion) break
      add(by, seq, weight * Math.min(1, Math.max(0, (score - floor) / span)) + evenWeakOnes * (1 + score))
    }
  }

  const usual = (topic.typical * topic.count + tuning.usualTopic * itemsToTrustTypical) / (topic.count + itemsToTrustTypical)
  const topics = topic.closest.map(({ seq, score }) => ({ seq, score: score - usual }))
  const looks = look.closest
    .map(({ seq, score, partScore }) => ({ seq, score: Math.max(score, partScore - tuning.partPenalty) }))
    .sort((one, other) => other.score - one.score || other.seq - one.seq)
  const sounds = sound.closest.map(({ seq, partScore }) => ({ seq, score: partScore }))
  addAbove('sound', sounds, tuning.soundFloor, tuning.soundSpan, tuning.soundReach, tuning.soundWeight)
  addAbove('topic', topics, tuning.topicFloor, tuning.topicSpan, tuning.topicReach, tuning.topicWeight)
  addAbove('look', looks, tuning.lookFloor, tuning.lookSpan, tuning.lookReach, tuning.lookWeight)
  if (described.closest.length) {
    const best = described.closest[0].score
    const floor = Math.max(minDescribedScore, (best + described.typical) / 2)
    addAbove('meaning', described.closest, floor, Math.max(best - floor, Number.EPSILON), 0, describedWeight)
  }
  const isLoose = isQuestion || (!isPending && !isUnderstood && !strict.length && !strengths.size)
  const words = isLoose ? loose : strict
  for (const { seq, score } of words) add('words', seq, score / words[0].score)
  if (!isQuestion && !isPending && !strengths.size && !related.length) {
    const [nearestTopic] = topics
    const [nearestLook] = looks
    if (nearestTopic?.score >= tuning.topicAlone) add('topic', nearestTopic.seq, evenWeakOnes)
    else if (nearestLook?.score >= tuning.lookAlone) add('look', nearestLook.seq, evenWeakOnes)
  }
  for (const seq of related) if (!strengths.has(seq)) add('related', seq, 0)
  const matches = [...strengths.keys()]
  colour?.forEach((seq, at) => {
    if (!hasText || strengths.has(seq)) add('colour', seq, colourWeight * (1 - at / colour.length))
  })
  const order = (hasText ? matches : [...strengths.keys()]).sort((one, other) => strengths.get(other)! - strengths.get(one)! || other - one)
  return { order, reasons }
}
