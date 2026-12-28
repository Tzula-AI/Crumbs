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
  InferenceSession: { create(address: string, options: { executionProviders: string[]; externalData?: { path: string; data: string }[] }): Promise<Session> }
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

interface Input {
  data: Float32Array | BigInt64Array
  dims: readonly number[]
}

interface ModelShape {
  externalData?: { path: string; name: string }
  output?: string
}

export class Model {
  private session: Promise<Session> | null = null

  constructor(
    private readonly name: string,
    private readonly shape: ModelShape = {}
  ) {}

  async run(given: Input | Record<string, Input>): Promise<Tensor> {
    const { Tensor, InferenceSession } = await loadRuntime()
    const { externalData, output } = this.shape
    this.session ??= InferenceSession.create(`/models/${this.name}`, {
      executionProviders: ['wasm'],
      ...(externalData && { externalData: [{ path: externalData.path, data: `/models/${externalData.name}` }] })
    })
    const session = await this.session
    const inputs = isInput(given) ? { [session.inputNames[0]]: given } : given
    const tensors = Object.entries(inputs).map(([name, { data, dims }]) => [name, new Tensor(data instanceof Float32Array ? 'float32' : 'int64', data, dims)])
    const outputs = await session.run(Object.fromEntries(tensors) as Record<string, Tensor>)
    return outputs[output ?? session.outputNames.at(-1)!]
  }
}

function isInput(given: Input | Record<string, Input>): given is Input {
  return Array.isArray(given.dims)
}
