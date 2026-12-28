import type { HexColor } from '@shared/types'

export type Lab = readonly [lightness: number, a: number, b: number]

interface Cluster {
  weight: number
  lab: Lab
}

const maxColors = 6
const maxAccents = 2
const maxSampledPixels = 40_000
const binSize = 0.04
const sameColorDistance = 0.09
const visibleShare = 0.01
const accentMinShare = 0.002
const accentMinChroma = 0.1
const accentMinDistance = 0.14
const neutralReach = 0.07
const reachPerChroma = 0.3
const minCloseness = 0.15
const lightnessImportance = 0.6
const dominanceStep = 0.1

const linearByByte = Float64Array.from({ length: 256 }, (_, byte) => {
  const channel = byte / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
})

export function rgbToLab(red: number, green: number, blue: number): Lab {
  const r = linearByByte[red]
  const g = linearByByte[green]
  const b = linearByByte[blue]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

export function hexToLab(hex: string): Lab | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  return match ? rgbToLab(parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)) : null
}

function labToHex([lightness, a, b]: Lab): HexColor {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ]
  const bytes = linear.map((value) => {
    const clamped = Math.min(1, Math.max(0, value))
    const channel = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
    return Math.round(channel * 255).toString(16).padStart(2, '0')
  })
  return `#${bytes.join('')}`
}

export function dominantColors(rgba: Uint8Array): HexColor[] {
  const bins = binPixels(rgba)
  const total = bins.reduce((sum, bin) => sum + bin.weight, 0)
  let clusters: Cluster[] = []
  for (let round = 0; round < 4; round++) clusters = groupAround(bins, clusters)
  clusters = mergeNearDuplicates(clusters)

  const chosen = clusters.filter((cluster) => cluster.weight / total >= visibleShare).slice(0, maxColors)
  for (const accent of findAccents(clusters, chosen, total)) {
    if (chosen.length === maxColors) {
      const leastNeutral = chosen.findLastIndex((cluster) => chroma(cluster.lab) < accentMinChroma)
      if (leastNeutral < 1) break
      chosen.splice(leastNeutral, 1)
    }
    chosen.push(accent)
  }
  return chosen.sort(byWeight).map((cluster) => labToHex(cluster.lab))
}

export function sharedColors(palettes: readonly (readonly HexColor[])[]): HexColor[] {
  const swatches = palettes.flatMap((palette) =>
    palette.flatMap((hex, rank) => {
      const lab = hexToLab(hex)
      return lab ? [{ lab, weight: 1 / (rank + 1) }] : []
    })
  )
  let clusters: Cluster[] = []
  for (let round = 0; round < 4; round++) clusters = groupAround(swatches.sort(byWeight), clusters)
  return mergeNearDuplicates(clusters)
    .slice(0, maxColors)
    .map(({ lab }) => labToHex(lab))
}

export function colorCloseness(palette: readonly string[], wanted: Lab): number {
  const reach = neutralReach + chroma(wanted) * reachPerChroma
  let best = 0
  palette.forEach((hex, rank) => {
    const lab = hexToLab(hex)
    if (!lab) return
    const apart = Math.hypot((lab[0] - wanted[0]) * lightnessImportance, lab[1] - wanted[1], lab[2] - wanted[2])
    best = Math.max(best, (1 - apart / reach) * (1 - rank * dominanceStep))
  })
  return best < minCloseness ? 0 : best
}

export function paletteCloseness(one: readonly string[], other: readonly string[]): number {
  let sum = 0
  let weights = 0
  one.forEach((hex, rank) => {
    const lab = hexToLab(hex)
    if (!lab) return
    const weight = 1 / (rank + 1)
    sum += weight * colorCloseness(other, lab)
    weights += weight
  })
  return weights ? sum / weights : 0
}

function findAccents(clusters: Cluster[], chosen: Cluster[], total: number): Cluster[] {
  const accents: Cluster[] = []
  const candidates = clusters
    .filter((cluster) => !chosen.includes(cluster))
    .filter((cluster) => cluster.weight / total >= accentMinShare && chroma(cluster.lab) >= accentMinChroma)
    .sort((one, other) => accentStrength(other) - accentStrength(one))
  for (const candidate of candidates) {
    if (accents.length === maxAccents) break
    const isNew = [...chosen, ...accents].every((kept) => distance(kept.lab, candidate.lab) >= accentMinDistance)
    if (isNew) accents.push(candidate)
  }
  return accents
}

function binPixels(rgba: Uint8Array): Cluster[] {
  const stride = Math.max(1, Math.ceil(rgba.length / 4 / maxSampledPixels)) * 4
  const bins = new Map<number, { weight: number; sum: [number, number, number] }>()
  for (let at = 0; at + 3 < rgba.length; at += stride) {
    if (rgba[at + 3] < 128) continue
    const [lightness, a, b] = rgbToLab(rgba[at], rgba[at + 1], rgba[at + 2])
    const key =
      Math.round(lightness / binSize) * 4096 + Math.round((a + 0.5) / binSize) * 64 + Math.round((b + 0.5) / binSize)
    const bin = bins.get(key)
    if (bin) {
      bin.weight++
      bin.sum[0] += lightness
      bin.sum[1] += a
      bin.sum[2] += b
    } else {
      bins.set(key, { weight: 1, sum: [lightness, a, b] })
    }
  }
  return [...bins.values()].map(({ weight, sum }) => ({ weight, lab: scale(sum, 1 / weight) })).sort(byWeight)
}

function groupAround(bins: Cluster[], seeds: Cluster[]): Cluster[] {
  const groups = seeds.map((seed) => ({ center: seed.lab, weight: 0, sum: [0, 0, 0] as [number, number, number] }))
  for (const bin of bins) {
    let nearest = groups[0]
    let nearestDistance = Infinity
    for (const group of groups) {
      const apart = distance(group.center, bin.lab)
      if (apart < nearestDistance) {
        nearest = group
        nearestDistance = apart
      }
    }
    if (nearestDistance > sameColorDistance) {
      nearest = { center: bin.lab, weight: 0, sum: [0, 0, 0] }
      groups.push(nearest)
    }
    nearest.weight += bin.weight
    for (const axis of [0, 1, 2] as const) nearest.sum[axis] += bin.lab[axis] * bin.weight
  }
  return groups
    .filter((group) => group.weight > 0)
    .map((group) => ({ weight: group.weight, lab: scale(group.sum, 1 / group.weight) }))
    .sort(byWeight)
}

function mergeNearDuplicates(clusters: Cluster[]): Cluster[] {
  const merged: Cluster[] = []
  for (const cluster of clusters) {
    const twin = merged.find((kept) => distance(kept.lab, cluster.lab) < sameColorDistance)
    if (twin) twin.weight += cluster.weight
    else merged.push({ ...cluster })
  }
  return merged.sort(byWeight)
}

const byWeight = (one: Cluster, other: Cluster) => other.weight - one.weight
const chroma = (lab: Lab) => Math.hypot(lab[1], lab[2])
const accentStrength = (cluster: Cluster) => chroma(cluster.lab) * Math.sqrt(cluster.weight)
const scale = (lab: Lab, by: number): Lab => [lab[0] * by, lab[1] * by, lab[2] * by]
const distance = (one: Lab, other: Lab) => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2])
