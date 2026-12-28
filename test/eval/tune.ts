import type { Scored, Sources } from '../../src/main/engine/retrieval/rank'
import { rank } from '../../src/main/engine/retrieval/rank'
import type { Tuning } from '../../src/main/engine/retrieval/tuning'
import type { Found } from '../../src/main/engine/indexing/scanner'
import type { Corpus, EvalQuery, QueryKind } from './corpus'
import { sourcesIn, type Outputs } from './library'
import { scoreOf, type Score } from './score'

const start: Tuning = {
  usualTopic: 0.24, partPenalty: 0.03, topicFloor: 0.12, topicAlone: 0.08, lookAlone: 0.03, topicSpan: 0.15, topicReach: 0.8, topicWeight: 0.8, lookFloor: 0.045, lookSpan: 0.08, lookReach: 0.6, lookWeight: 0.8
}
const choices: Record<Exclude<keyof Tuning, 'usualTopic'>, readonly number[]> = {
  topicFloor: [0.08, 0.1, 0.12, 0.14, 0.15, 0.16, 0.17, 0.18, 0.2],
  topicAlone: [0, 0.03, 0.06, 0.08, 0.1, 0.12, 0.14, 0.16],
  lookAlone: [0, 0.01, 0.02, 0.03, 0.04, 0.05],
  lookFloor: [0.02, 0.03, 0.035, 0.04, 0.045, 0.05, 0.055, 0.06, 0.07],
  partPenalty: [0, 0.005, 0.01, 0.015, 0.02, 0.025, 0.03, 0.04],
  topicWeight: [0.3, 0.45, 0.6, 0.8, 1, 1.3, 1.6],
  lookWeight: [0.3, 0.45, 0.6, 0.8, 1, 1.3, 1.6],
  topicSpan: [0.05, 0.1, 0.15, 0.2, 0.3],
  lookSpan: [0.03, 0.05, 0.08, 0.12, 0.16],
  topicReach: [0.5, 0.6, 0.7, 0.8, 0.85, 0.9],
  lookReach: [0.3, 0.45, 0.6, 0.7, 0.8]
}
const mostRounds = 6
const keptPerSource = 60
const wantedQuiet = 92
const quietMatters = 2

export async function tune(dir: string, corpus: Corpus, outputs: Outputs, before: Score): Promise<Tuning> {
  const seen = await sourcesIn(dir, corpus, outputs, 'dev')
  const small = seen.map(({ query, seqOf, sources }) => ({ query, idOf: new Map([...seqOf].map(([id, seq]) => [seq, id])), sources: shortened(sources) }))
  const worth = (tuning: Tuning) => valueOf(small.map(({ query, idOf, sources }) => ({ query, found: rank(sources, tuning, false).order.slice(0, 10).map((seq) => idOf.get(seq)!), ms: 0 })), before)
  const typicals = seen.map(({ sources }) => sources.topic.typical).sort((one, other) => one - other)
  const best = { ...start, usualTopic: Math.round(typicals[typicals.length >> 1] * 1000) / 1000 }
  let bestWorth = worth(best)
  for (let round = 0; round < mostRounds; round++) {
    const before = bestWorth
    for (const name of Object.keys(choices) as (keyof typeof choices)[]) {
      for (const value of choices[name]) {
        const now = worth({ ...best, [name]: value })
        if (now <= bestWorth) continue
        bestWorth = now
        best[name] = value
      }
    }
    if (bestWorth === before) break
  }
  return best
}

function valueOf(answers: { query: EvalQuery; found: string[]; ms: number }[], before: Score): number {
  const { kinds, absent } = scoreOf(answers)
  const scores = Object.values(kinds).map(({ ndcg, recall }) => (ndcg + recall) / 2)
  const lost = Object.entries(kinds).reduce((sum, [kind, { ndcg, recall }]) => {
    const then = before.kinds[kind as QueryKind]!
    return sum + Math.max(0, then.ndcg - ndcg) + Math.max(0, then.recall - recall)
  }, 0)
  return scores.reduce((sum, score) => sum + score, 0) / scores.length - lost - quietMatters * Math.max(0, wantedQuiet - absent.atMostOneWrong)
}

function shortened(sources: Sources): Sources {
  const firstOf = (found: Found): Found => ({ ...found, closest: found.closest.slice(0, keptPerSource) })
  const first = (scored: Scored[]) => scored.slice(0, keptPerSource)
  return { ...sources, strict: first(sources.strict), loose: first(sources.loose), topic: firstOf(sources.topic), look: firstOf(sources.look) }
}
