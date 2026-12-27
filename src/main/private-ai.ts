import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PrivateAi } from './engine/contract'

export const privateAiFile = 'ai.local.json'

export function readPrivateAi(folder: string): PrivateAi | undefined {
  let text: string
  try {
    text = readFileSync(join(folder, privateAiFile), 'utf8')
  } catch {
    return undefined
  }
  const { baseUrl, model, embedModel = '', key } = JSON.parse(text)
  for (const [name, value] of Object.entries({ baseUrl, model, key })) {
    if (typeof value !== 'string' || !value) throw new Error(`${privateAiFile} needs "${name}".`)
  }
  if (!/^https?:\/\//.test(baseUrl)) throw new Error(`"baseUrl" in ${privateAiFile} must be a web address.`)
  return { baseUrl: baseUrl.replace(/\/+$/, ''), model, embedModel, key }
}
