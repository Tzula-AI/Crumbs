export interface Tensor {
  readonly dims: readonly number[]
  readonly data: Float32Array
}

export interface Session {
  readonly inputNames: readonly string[]
  readonly outputNames: readonly string[]
  run(inputs: Record<string, Tensor>): Promise<Record<string, Tensor>>
}

interface OnnxRuntime {
  env: { logLevel: string; wasm: { numThreads: number; wasmPaths: string } }
  Tensor: new (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: readonly number[]) => Tensor
  InferenceSession: { create(address: string, options: { executionProviders: string[] }): Promise<Session> }
}

const maxThreads = 4
const runtimeAddress = '/runtime/ort.wasm.min.mjs'

let runtime: Promise<OnnxRuntime> | null = null

export function loadRuntime(): Promise<OnnxRuntime> {
  runtime ??= (import(runtimeAddress) as Promise<OnnxRuntime>).then((loaded) => {
    loaded.env.logLevel = 'error'
    loaded.env.wasm.wasmPaths = '/runtime/'
    loaded.env.wasm.numThreads = Math.max(1, Math.min(maxThreads, Math.floor(navigator.hardwareConcurrency / 2)))
    return loaded
  })
  return runtime
}

export class Model {
  private session: Promise<Session> | null = null

  constructor(private readonly name: string) {}

  async run(data: Float32Array | BigInt64Array, dims: readonly number[]): Promise<Tensor> {
    const { Tensor, InferenceSession } = await loadRuntime()
    this.session ??= InferenceSession.create(`/models/${this.name}`, { executionProviders: ['wasm'] })
    const session = await this.session
    const input = new Tensor(data instanceof Float32Array ? 'float32' : 'int64', data, dims)
    const outputs = await session.run({ [session.inputNames[0]]: input })
    return outputs[session.outputNames.at(-1)!]
  }
}
