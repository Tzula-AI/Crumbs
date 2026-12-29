import { Tokenizer } from '@huggingface/tokenizers'
import { Model } from './onnx'

const maxTokens = 256
const lastToken = 102
const keptNumbers = 256
const beforeSearch = 'Represent this sentence for searching relevant passages: '

const model = new Model('meaning.onnx', { externalData: { path: 'model_quantized.onnx_data', name: 'meaning.onnx_data' }, output: 'sentence_embedding' })
let tokenizer: Promise<Tokenizer> | null = null
let lastSearch: { words: string; meaning: Promise<number[]> } | null = null

export async function meaningOfPassages(passages: readonly string[]): Promise<number[][]> {
  const vectors: number[][] = []
  for (const passage of passages) vectors.push(await meaningOf(passage))
  return vectors
}

export function meaningOfSearch(words: string): Promise<number[]> {
  if (words === lastSearch?.words) return lastSearch.meaning
  const meaning = meaningOf(beforeSearch + words)
  lastSearch = { words, meaning }
  meaning.catch(() => (lastSearch = null))
  return meaning
}

async function meaningOf(text: string): Promise<number[]> {
  tokenizer ??= fetch('/models/meaning-tokenizer.json')
    .then((reply) => reply.json())
    .then((description) => new Tokenizer(description, {}))
  const ids = (await tokenizer).encode(text).ids.slice(0, maxTokens)
  if (ids.length === maxTokens) ids[maxTokens - 1] = lastToken
  const dims = [1, ids.length]
  const { data } = await model.run({
    input_ids: { data: BigInt64Array.from(ids, BigInt), dims },
    attention_mask: { data: new BigInt64Array(ids.length).fill(1n), dims },
    token_type_ids: { data: new BigInt64Array(ids.length), dims }
  })
  const kept = Array.from(data.subarray(0, keptNumbers))
  const length = Math.hypot(...kept)
  return kept.map((value) => value / length)
}
