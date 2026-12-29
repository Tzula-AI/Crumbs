export interface Tensor {
  readonly dims: readonly number[]
  readonly data: Float32Array
}

type Numbers = Float32Array | BigInt64Array | Uint8Array

export interface Session {
  readonly inputNames: readonly string[]
  run(inputs: Record<string, Tensor>): Promise<Record<string, Tensor>>
}

interface OnnxRuntime {
  env: { logLevel: string; wasm: { numThreads: number; wasmPaths: string } }
  Tensor: new (type: 'float32' | 'int64' | 'bool', data: Numbers, dims: readonly number[]) => Tensor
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

export interface Input {
  data: Numbers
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
    const outputs = await this.runAll(given)
    return outputs[this.shape.output ?? Object.keys(outputs).at(-1)!]
  }

  async runAll(given: Input | Record<string, Input>): Promise<Record<string, Tensor>> {
    const { Tensor, InferenceSession } = await loadRuntime()
    const { externalData } = this.shape
    this.session ??= InferenceSession.create(`/models/${this.name}`, {
      executionProviders: ['wasm'],
      ...(externalData && { externalData: [{ path: externalData.path, data: `/models/${externalData.name}` }] })
    })
    const session = await this.session
    const inputs = isInput(given) ? { [session.inputNames[0]]: given } : given
    const tensors = Object.entries(inputs).map(([name, { data, dims }]) => [name, new Tensor(typeOf(data), data, dims)])
    return session.run(Object.fromEntries(tensors) as Record<string, Tensor>)
  }
}

function typeOf(data: Numbers): 'float32' | 'int64' | 'bool' {
  if (data instanceof Float32Array) return 'float32'
  return data instanceof BigInt64Array ? 'int64' : 'bool'
}

function isInput(given: Input | Record<string, Input>): given is Input {
  return Array.isArray(given.dims)
}
