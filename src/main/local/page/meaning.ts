import { Tokenizer } from '@huggingface/tokenizers'
import { Model } from './onnx'

const edge = 224
const maxTokens = 64
const paddingToken = 1

const pictureModel = new Model('pictures.onnx')
const wordModel = new Model('words.onnx')
let tokenizer: Promise<Tokenizer> | null = null

export async function meaningOfPicture(picture: ImageBitmap): Promise<number[]> {
  const pen = new OffscreenCanvas(edge, edge).getContext('2d', { willReadFrequently: true })!
  pen.fillStyle = '#ffffff'
  pen.fillRect(0, 0, edge, edge)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(picture, 0, 0, edge, edge)
  const { data } = pen.getImageData(0, 0, edge, edge)
  const input = new Float32Array(3 * edge * edge)
  for (let pixel = 0; pixel < edge * edge; pixel++) {
    for (let channel = 0; channel < 3; channel++) input[channel * edge * edge + pixel] = data[pixel * 4 + channel] / 127.5 - 1
  }
  return unit((await pictureModel.run(input, [1, 3, edge, edge])).data)
}

export async function meaningOfWords(words: string): Promise<number[]> {
  tokenizer ??= fetch('/models/tokenizer.json')
    .then((reply) => reply.json())
    .then((description) => new Tokenizer(description, {}))
  const plain = words.toLowerCase().replace(/[!-/:-@[-`{-~]/g, '')
  const { ids } = (await tokenizer).encode(plain)
  const input = new BigInt64Array(maxTokens).fill(BigInt(paddingToken))
  ids.slice(0, maxTokens).forEach((id, index) => (input[index] = BigInt(id)))
  return unit((await wordModel.run(input, [1, maxTokens])).data)
}

function unit(values: Float32Array): number[] {
  const length = Math.hypot(...values)
  return Array.from(values, (value) => value / length)
}
