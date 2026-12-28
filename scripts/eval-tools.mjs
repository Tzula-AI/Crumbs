import { homedir } from 'node:os'
import { join } from 'node:path'
import { runnerImport } from 'vite'

export const root = join(import.meta.dirname, '..')
export const data = join(root, 'test/eval/data')
export const cache = process.env.CRUMBS_EVAL_CACHE ?? join(homedir(), '.cache/crumbs-eval')

export async function loadTools() {
  const { module } = await runnerImport(join(root, 'test/eval/tools.ts'), { resolve: { alias: { '@shared': join(root, 'src/shared') } } })
  return module
}
