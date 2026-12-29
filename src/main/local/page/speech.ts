import { Tokenizer } from '@huggingface/tokenizers'
import { Model, type Input } from './onnx'

export const speechRate = 16_000
const layers = 8
const heads = 8
const headSize = 52
const firstToken = 1
const lastToken = 2
const tokensPerSecond = 6.5
const surest = -0.5
const loudestPeak = 0.5
const frameSamples = 400
const quietShare = 0.05
const framesAround = 8
const leastWords = 2
const leastVariety = 0.4

const listener = new Model('speech-heard.onnx')
const writer = new Model('speech-written.onnx')
let tokenizer: Promise<Tokenizer> | null = null

export async function spokenWords(samples: Float32Array): Promise<string> {
  const voice = withoutQuietEnds(samples)
  if (voice.length < speechRate / 4) return ''
  const heard = await listener.run({ data: voice, dims: [1, voice.length] })
  const past = noPast()
  const written: number[] = []
  let sureness = 0
  let token = firstToken
  const most = Math.ceil((voice.length / speechRate) * tokensPerSecond) + 2
  for (let step = 0; step < most; step++) {
    const outputs = await writer.runAll({
      ...past,
      input_ids: { data: BigInt64Array.of(BigInt(token)), dims: [1, 1] },
      encoder_hidden_states: heard,
      use_cache_branch: { data: Uint8Array.of(step ? 1 : 0), dims: [1] }
    })
    const next = likeliest(outputs.logits.data)
    sureness += next.sureness
    if (next.token === lastToken) return trusted(written, sureness / (step + 1))
    token = next.token
    written.push(token)
    for (const name of Object.keys(past)) {
      if (!step || name.includes('.decoder.')) past[name] = outputs[name.replace('past_key_values', 'present')]
    }
  }
  return trusted(written, sureness / most)
}

function noPast(): Record<string, Input> {
  const names = Array.from({ length: layers }, (_, layer) => ['decoder.key', 'decoder.value', 'encoder.key', 'encoder.value'].map((name) => `past_key_values.${layer}.${name}`)).flat()
  return Object.fromEntries(names.map((name) => [name, { data: new Float32Array(0), dims: [1, heads, 0, headSize] }]))
}

function likeliest(scores: Float32Array): { token: number; sureness: number } {
  let token = 0
  for (let at = 1; at < scores.length; at++) if (scores[at] > scores[token]) token = at
  const others = scores.reduce((sum, score) => sum + Math.exp(score - scores[token]), 0)
  return { token, sureness: -Math.log(others) }
}

async function trusted(written: number[], sureness: number): Promise<string> {
  if (sureness < surest || !written.length) return ''
  tokenizer ??= fetch('/models/speech-tokenizer.json')
    .then((reply) => reply.json())
    .then((description) => new Tokenizer(description, {}))
  const text = (await tokenizer).decode(written, { skip_special_tokens: true }).trim()
  return isLikelySpeech(text) ? text : ''
}

export function isLikelySpeech(text: string): boolean {
  if (text.includes('♪')) return false
  const words = text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? []
  if (words.length < leastWords) return false
  const pairs = words.slice(1).map((word, at) => `${words[at]} ${word}`)
  return pairs.length < 8 || new Set(pairs).size / pairs.length >= leastVariety
}

export function withoutQuietEnds(samples: Float32Array): Float32Array {
  const middle = samples.reduce((sum, value) => sum + value, 0) / (samples.length || 1)
  const frames = Array.from({ length: Math.floor(samples.length / frameSamples) }, (_, frame) => {
    const part = samples.subarray(frame * frameSamples, (frame + 1) * frameSamples)
    return Math.sqrt(part.reduce((sum, value) => sum + (value - middle) ** 2, 0) / frameSamples)
  })
  const least = Math.max(...frames) * quietShare
  const first = Math.max(0, frames.findIndex((loudness) => loudness > least) - framesAround)
  const last = frames.findLastIndex((loudness) => loudness > least) + framesAround + 1
  const kept = samples.slice(first * frameSamples, last * frameSamples).map((value) => value - middle)
  const peak = kept.reduce((top, value) => Math.max(top, Math.abs(value)), 0)
  return peak ? kept.map((value) => (value / peak) * loudestPeak) : new Float32Array(0)
}
