import { samplesOf, sliceOf } from './decode'
import { Model } from './onnx'
import { meaningOfSearch } from './passages'
import known from './sound-words.json'
import { loudnessOverTime } from './spectrum'
import { speechRate, spokenWords } from './speech'

interface Moment {
  second: number
  vector: number[]
}

export interface Heard {
  moments: Moment[]
  word: string
  speech: string
}

const rate = 48_000
const momentSeconds = 10
const shape = { rate, size: 1024, hop: 480, bands: 64, from: 50, to: 14_000 }
const silence = 0.001
const mostMusicInSpeech = 0.2
const leastLikeness = 0.46
const sureLikeness = 0.55
const noLikeness = 0.3
const leastSure = 0.5
const leastCalm = 0.1
const leastFast = 0.2

const model = new Model('sounds.onnx')
const middle = Float32Array.from(known.middle)
const words = known.words.map(({ word, group, heard, meant }) => ({ word, group, heard: small(heard), meant: meant.map(small) }))
const [calm, fast] = ['calm', 'fast'].map((mood) => words.find(({ word }) => word === mood)!.heard)

export async function hear(address: string, from: number, seconds: number, total: number): Promise<Heard> {
  const slice = await sliceOf(address, from, seconds, total)
  const samples = await samplesOf(slice, seconds, rate)
  const isSilent = samples.every((value) => Math.abs(value) < silence)
  if (isSilent) return { moments: [], word: '', speech: '' }
  const moments: Moment[] = []
  const count = Math.max(1, Math.round(samples.length / rate / momentSeconds))
  for (let at = 0; at < count; at++) {
    const start = Math.floor((at * Math.max(0, samples.length - momentSeconds * rate)) / Math.max(1, count - 1))
    const part = samples.subarray(start, start + momentSeconds * rate)
    if (part.some((value) => Math.abs(value) >= silence)) moments.push({ second: Math.round(from + start / rate), vector: await soundOf(part) })
  }
  const whole = unit(moments.reduce((sum, { vector }) => sum.map((value, at) => value + vector[at]), new Float32Array(known.middle.length)))
  const ranked = words.filter(({ group }) => group !== 'mood').map((one) => ({ ...one, likeness: dot(whole, one.heard) })).sort((one, other) => other.likeness - one.likeness)
  const bestOf = (wanted: string) => ranked.find(({ group }) => group === wanted)!.likeness
  const isMusic = bestOf('music') - bestOf('voice') > mostMusicInSpeech
  const [best] = ranked
  const calmness = dot(whole, calm) - dot(whole, fast)
  const mood = best.group !== 'music' ? '' : calmness > leastCalm ? 'calm ' : calmness < -leastFast ? 'fast ' : ''
  return {
    moments,
    word: best.likeness >= leastSure ? mood + best.word : '',
    speech: isMusic ? '' : await spokenWords(await samplesOf(slice, seconds, speechRate))
  }
}

export async function soundOfSearch(search: string): Promise<number[] | null> {
  const meaning = await meaningOfSearch(search)
  const nearest = words
    .map(({ heard, meant }) => ({ heard, likeness: Math.max(-1, ...meant.map((one) => dot(meaning, one))) }))
    .reduce((best, one) => (one.likeness > best.likeness ? one : best))
  const share = Math.min(1, (nearest.likeness - noLikeness) / (sureLikeness - noLikeness))
  return nearest.likeness >= leastLikeness ? Array.from(nearest.heard, (value) => value * share) : null
}

async function soundOf(samples: Float32Array): Promise<number[]> {
  const size = momentSeconds * rate
  const filled = new Float32Array(size)
  const repeats = Math.max(1, Math.floor(size / samples.length))
  for (let at = 0; at < repeats; at++) filled.set(samples, at * samples.length)
  const { data, frames } = loudnessOverTime(filled, shape)
  const vector = unit((await model.run({ data, dims: [1, 1, frames, shape.bands] })).data)
  return Array.from(unit(vector.map((value, at) => value - middle[at])))
}

function small(text: string): Float32Array {
  const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))
  return unit(Float32Array.from(new Int8Array(bytes.buffer)))
}

function unit(values: Float32Array): Float32Array {
  const length = Math.hypot(...values) || 1
  return values.map((value) => value / length)
}

function dot(one: ArrayLike<number>, other: Float32Array): number {
  return other.reduce((sum, value, at) => sum + value * one[at], 0)
}
