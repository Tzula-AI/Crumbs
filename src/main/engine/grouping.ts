import type { HexColor } from '@shared/types'
import { hexToLab, sharedColors, type Lab } from './colors'

export interface Groupable {
  seq: number
  createdAt: number
  tags: string[]
  colors: HexColor[]
  vector: Float32Array | undefined
  look: Float32Array | undefined
}

export interface Look {
  tags: [tag: string, share: number][]
  colors: HexColor[]
  center?: number[]
  namedFrom?: string[]
}

interface Swatch {
  lab: Lab
  weight: number
}

const maxGroups = 6
const closeEnough = 0.45
const minSeparation = 0.15
const tagWeight = 0.5
const meaningWeight = 0.4
const colorWeight = 0.3
const lookWeight = 0.5
const unrelatedLook = 0.5
const lookRange = 0.3
const trustInColorAlone = 0.7
const unrelatedMeaning = 0.3
const meaningRange = 0.5
const colorReach = 0.25
const neutralWeight = 0.1
const weightPerChroma = 5
const fullColorPresence = 0.5
const maxLookTags = 12
const minTagShare = 0.25
const lookTagWeight = 0.65

export function findGroups(items: readonly Groupable[], minItems: number): number[][] {
  const alike = similarities(items)
  const count = items.length
  const meanTo = (from: number, group: readonly number[]) => {
    let sum = 0
    let others = 0
    for (const to of group) {
      if (to === from) continue
      sum += alike[from * count + to]
      others++
    }
    return others ? sum / others : 0
  }

  let pool = items.map((_, index) => index)
  const groups: number[][] = []
  while (groups.length < maxGroups && pool.length >= minItems) {
    let group: number[] = []
    for (const seed of pool) {
      const near = pool.filter((other) => other === seed || alike[seed * count + other] >= closeEnough)
      if (near.length > group.length) group = near
    }
    for (let round = 0; round < 2; round++) {
      const around = group
      group = pool.filter((index) => meanTo(index, around) >= closeEnough)
    }
    if (group.length < minItems) break
    const members = new Set(group)
    pool = pool.filter((index) => !members.has(index))
    const outside = items.flatMap((_, index) => (members.has(index) ? [] : [index]))
    const inner = group.reduce((sum, index) => sum + meanTo(index, group), 0) / group.length
    const outer = group.reduce((sum, index) => sum + meanTo(index, outside), 0) / group.length
    if (inner - outer >= minSeparation) groups.push(group)
  }
  return groups.map((group) => group.map((index) => items[index].seq))
}

export function lookOf(items: readonly Pick<Groupable, 'tags' | 'colors' | 'look'>[]): Look {
  const counts = new Map<string, number>()
  for (const { tags } of items) for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  const tags = [...counts]
    .map(([tag, count]): [string, number] => [tag, count / items.length])
    .filter(([, share]) => share >= minTagShare)
    .sort((one, other) => other[1] - one[1] || one[0].localeCompare(other[0]))
  const looks = items.flatMap(({ look }) => look ?? [])
  const center = looks.length
    ? Array.from(looks[0], (_, axis) => Number((looks.reduce((sum, look) => sum + look[axis], 0) / looks.length).toFixed(5)))
    : undefined
  return { tags: tags.slice(0, maxLookTags), colors: sharedColors(items.map(({ colors }) => colors)), ...(center && { center }) }
}

export function lookCloseness(one: Look, other: Look): number {
  const colors = colorSimilarity(swatches(one.colors), swatches(other.colors))
  const named =
    one.tags.length || other.tags.length
      ? lookTagWeight * cosine(new Map(one.tags), new Map(other.tags)) + (1 - lookTagWeight) * colors
      : colors
  if (!one.center || !other.center) return named
  const lengths = Math.hypot(...one.center) * Math.hypot(...other.center)
  return (named + scaledLook(dot(one.center, other.center) / lengths)) / 2
}

function similarities(items: readonly Groupable[]): Float32Array {
  const itemsWithTag = new Map<string, number>()
  for (const { tags } of items) for (const tag of tags) itemsWithTag.set(tag, (itemsWithTag.get(tag) ?? 0) + 1)
  const features = items.map(({ tags, colors, vector, look }) => ({
    tags: new Map(tags.map((tag) => [tag, Math.log(1 + items.length / itemsWithTag.get(tag)!)])),
    colors: swatches(colors),
    vector,
    look
  }))

  const alike = new Float32Array(items.length ** 2)
  for (let one = 0; one < items.length; one++) {
    for (let other = one + 1; other < items.length; other++) {
      const a = features[one]
      const b = features[other]
      let sum = colorWeight * colorSimilarity(a.colors, b.colors)
      let weights = colorWeight
      if (a.tags.size && b.tags.size) {
        sum += tagWeight * cosine(a.tags, b.tags)
        weights += tagWeight
      }
      if (a.vector && a.vector.length === b.vector?.length) {
        sum += meaningWeight * Math.min(1, Math.max(0, (dot(a.vector, b.vector!) - unrelatedMeaning) / meaningRange))
        weights += meaningWeight
      }
      if (a.look && b.look) {
        sum += lookWeight * scaledLook(dot(a.look, b.look))
        weights += lookWeight
      }
      const score = (sum / weights) * (weights === colorWeight ? trustInColorAlone : 1)
      alike[one * items.length + other] = score
      alike[other * items.length + one] = score
    }
  }
  return alike
}

function scaledLook(closeness: number): number {
  return Math.min(1, Math.max(0, (closeness - unrelatedLook) / lookRange))
}

function dot(one: ArrayLike<number>, other: ArrayLike<number>): number {
  let sum = 0
  for (let at = 0; at < one.length; at++) sum += one[at] * other[at]
  return sum
}

function swatches(colors: readonly HexColor[]): Swatch[] {
  return colors.flatMap((hex, rank) => {
    const lab = hexToLab(hex)
    if (!lab) return []
    const vividness = Math.min(1, neutralWeight + Math.hypot(lab[1], lab[2]) * weightPerChroma)
    return [{ lab, weight: vividness / (rank + 1) }]
  })
}

function colorSimilarity(one: readonly Swatch[], other: readonly Swatch[]): number {
  return (matchIn(one, other) + matchIn(other, one)) / 2
}

function matchIn(own: readonly Swatch[], others: readonly Swatch[]): number {
  let matched = 0
  let weights = 0
  for (const { lab, weight } of own) {
    let best = 0
    for (const { lab: wanted } of others) {
      best = Math.max(best, 1 - Math.hypot(lab[0] - wanted[0], lab[1] - wanted[1], lab[2] - wanted[2]) / colorReach)
    }
    matched += best * weight
    weights += weight
  }
  return weights ? matched / Math.max(weights, fullColorPresence) : 0
}

function cosine(one: ReadonlyMap<string, number>, other: ReadonlyMap<string, number>): number {
  let shared = 0
  for (const [tag, weight] of one) shared += weight * (other.get(tag) ?? 0)
  return shared && shared / (Math.hypot(...one.values()) * Math.hypot(...other.values()))
}
