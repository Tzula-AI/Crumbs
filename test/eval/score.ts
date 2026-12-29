import type { QueryKind } from './corpus'
import type { Answer } from './library'

export interface KindScore {
  queries: number
  ndcg: number
  recall: number
  firstHit: number
}

export interface AbsentScore {
  queries: number
  atMostOneWrong: number
  wrongShown: number
}

export interface Score {
  kinds: Partial<Record<QueryKind, KindScore>>
  absent: AbsentScore
  absentSounds?: AbsentScore
}

const depth = 10

const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const points = (share: number) => Math.round(share * 1000) / 10

export function scoreOf(answers: readonly Answer[]): Score {
  const kinds: Score['kinds'] = {}
  for (const [kind, group] of Map.groupBy(answers, ({ query }) => query.kind)) {
    if (kind === 'nothing fits' || kind === 'no such sound') continue
    const judged = group.map(({ query, found }) => {
      const right = new Set(query.relevant)
      const hits = found.slice(0, depth).map((id) => right.has(id))
      const best = Math.min(depth, right.size)
      const gain = hits.reduce((sum, isRight, rank) => sum + (isRight ? 1 / Math.log2(rank + 2) : 0), 0)
      const bestGain = Array.from({ length: best }, (_, rank) => 1 / Math.log2(rank + 2)).reduce((sum, value) => sum + value, 0)
      return { ndcg: gain / bestGain, recall: hits.filter(Boolean).length / best, firstHit: hits.includes(true) ? 1 / (hits.indexOf(true) + 1) : 0 }
    })
    kinds[kind] = {
      queries: group.length,
      ndcg: points(average(judged.map(({ ndcg }) => ndcg))),
      recall: points(average(judged.map(({ recall }) => recall))),
      firstHit: points(average(judged.map(({ firstHit }) => firstHit)))
    }
  }
  const absentSounds = absentScore(answers, 'no such sound')
  return { kinds, absent: absentScore(answers, 'nothing fits'), ...(absentSounds.queries && { absentSounds }) }
}

function absentScore(answers: readonly Answer[], kind: QueryKind): AbsentScore {
  const wrong = answers.filter(({ query }) => query.kind === kind).map(({ found }) => Math.min(depth, found.length))
  return { queries: wrong.length, atMostOneWrong: points(average(wrong.map((count) => (count <= 1 ? 1 : 0)))), wrongShown: Math.round(average(wrong) * 10) / 10 }
}

export function tableOf(score: Score, before?: Score): string {
  const change = (now: number, then: number | undefined) => (then === undefined ? `${now.toFixed(1)}` : `${now.toFixed(1)} (${now >= then ? '+' : ''}${(now - then).toFixed(1)})`)
  const rows = Object.entries(score.kinds).map(([kind, now]) => {
    const then = before?.kinds[kind as QueryKind]
    return `| ${kind} | ${now.queries} | ${change(now.ndcg, then?.ndcg)} | ${change(now.recall, then?.recall)} | ${change(now.firstHit, then?.firstHit)} |`
  })
  const told = (name: string, now: AbsentScore, then?: AbsentScore) =>
    `${name}: ${change(now.atMostOneWrong, then?.atMostOneWrong)}% of ${now.queries} queries show at most one wrong result; ${change(now.wrongShown, then?.wrongShown)} wrong shown on average.`
  return [
    '| Kind | Queries | nDCG@10 | Recall@10 | First hit (MRR) |', '|---|---|---|---|---|', ...rows, '',
    told('Nothing fits', score.absent, before?.absent),
    ...(score.absentSounds ? [told('No such sound', score.absentSounds, before?.absentSounds)] : [])
  ].join('\n')
}
