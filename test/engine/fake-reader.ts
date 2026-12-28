import type { InstalledModels, LocalReader, PicturePart } from '../../src/main/engine/contract'

const meanings: [words: RegExp, color: string, axis: number][] = [
  [/cat|pet/, '200,90,40', 0],
  [/sea|wave/, '20,60,220', 1]
]
const axes = [0, 1, 2]

const topics = [/money|invoice|salary/i, /garden|tomato/i]

function topicOf(text: string, unknown: number): Float32Array {
  const at = topics.findIndex((words) => words.test(text))
  return Float32Array.from([0, 1, 2, 3], (axis) => (axis === (at < 0 ? unknown : at) ? 1 : 0))
}

export class FakeReader implements LocalReader {
  versions = { look: 'fake/1', words: 'fake-words/1', parts: 'fake-parts/1', text: 'fake-text/1' }
  readonly downloadBytes = 100
  has: InstalledModels = 'none'
  closed = 0
  readonly looked: Uint8Array[] = []
  readonly readWordsOf: Uint8Array[] = []
  readonly asked: string[] = []
  readonly passages: string[] = []
  partsOf: (bytes: Uint8Array) => PicturePart[] = () => []
  words: (bytes: Uint8Array) => string = () => ''
  beforeReading: () => Promise<void> = async () => undefined
  beforeWords: () => Promise<void> = async () => undefined
  installation: (received: (bytes: number) => void, stopped: AbortSignal) => Promise<void> = async () => undefined

  async installed() {
    return this.has
  }
  async install(received: (bytes: number) => void, stopped: AbortSignal) {
    await this.installation(received, stopped)
    stopped.throwIfAborted()
    this.has = 'all'
  }
  async uninstall() {
    this.has = 'none'
  }
  async lookAt(bytes: Uint8Array) {
    this.looked.push(bytes)
    await this.beforeReading()
    const color = bytes.subarray(12, 15).join()
    const axis = meanings.find(([, known]) => known === color)?.[2] ?? 2
    return Float32Array.from(axes, (at) => (at === axis ? 1 : 0))
  }
  async lookAtParts(bytes: Uint8Array) {
    return this.partsOf(bytes)
  }
  async readWords(bytes: Uint8Array) {
    this.readWordsOf.push(bytes)
    await this.beforeReading()
    return this.words(bytes)
  }
  async embedText(words: string) {
    this.asked.push(words)
    await this.beforeWords()
    const axis = meanings.find(([known]) => known.test(words))?.[2]
    return Float32Array.from(axes, (at) => (at === axis ? 1 : 0))
  }
  async embedPassages(passages: readonly string[]) {
    this.passages.push(...passages)
    return passages.map((passage) => topicOf(passage, 2))
  }
  async embedSearch(words: string) {
    return topicOf(words, 3)
  }
  close() {
    this.closed++
  }
}
