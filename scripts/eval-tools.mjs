import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { runnerImport } from 'vite'

export const root = join(import.meta.dirname, '..')
export const data = join(root, 'test/eval/data')
export const cache = process.env.CRUMBS_EVAL_CACHE ?? join(homedir(), '.cache/crumbs-eval')

export async function inLibrary(work) {
  const dir = await mkdtemp(join(tmpdir(), 'crumbs-eval-'))
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function loadTools() {
  const { module } = await runnerImport(join(root, 'test/eval/tools.ts'), { resolve: { alias: { '@shared': join(root, 'src/shared') } } })
  return module
}

export async function loadCorpus({ buildCorpus, unpack }) {
  const read = (name) => readFile(join(data, name))
  const corpus = buildCorpus(JSON.parse(await read('museum.json')))
  const outputs = unpack(JSON.parse(await read('outputs.json')), {
    whole: new Int8Array(Buffer.concat([await read('outputs.bin'), await read('outputs-tuning.bin')])), parts: await read('parts.bin'), text: new Int8Array(await read('text.bin'))
  })
  return { corpus, outputs }
}

export async function loadSounds({ withSounds, withHeard, unpackSounds }, { corpus, outputs }) {
  const [list, facts, vectors] = await Promise.all(['sounds.json', 'heard.json', 'heard.bin'].map((name) => readFile(join(data, name))))
  return { corpus: withSounds(corpus, JSON.parse(list)), outputs: withHeard(outputs, unpackSounds(JSON.parse(facts), new Int8Array(vectors))) }
}
