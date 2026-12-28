import type { ModelsFound } from '@shared/types'
import { requestJson } from '../signin/request'
import { validBaseUrl } from '../settings'

const forSearch = /embed/i
const notForReading = /embed|whisper|transcri|\btts\b|speech|audio|realtime|dall-e|\bimage\b|imagen|sora|video|moderation|rerank|guard/i
const smallAndSeeing = [/claude-haiku/i, /\bgpt-[\d.]+-(luna|mini)\b/i, /\bgemini-[\d.]+-flash\b/i, /\bgpt-[\d.]+-nano\b/i]
const longestList = 5000

interface Listed {
  id: string
  isForSearch: boolean
  reads: boolean
}

export async function findModels(fetcher: typeof fetch, address: string, key: string): Promise<ModelsFound> {
  const base = validBaseUrl(address)
  const places = /\/v\d\w*$/.test(base) ? [base] : [base, `${base}/v1`]
  let isRefused = false
  for (const place of places) {
    const { status, reply } = await requestJson(fetcher, `${place}/models`, {
      bearer: key,
      headers: key && new URL(place).hostname === 'api.anthropic.com' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : {}
    })
    if (status === 200 && Array.isArray(reply.data)) return sorted(place, reply.data)
    isRefused ||= status === 401 || status === 403
  }
  if (isRefused) throw new Error(key ? 'The key was not accepted.' : 'This server needs a key.')
  return { address: base, models: [], searchModels: [], suggested: '' }
}

function sorted(address: string, data: unknown[]): ModelsFound {
  const listed = data.slice(0, longestList).flatMap((entry) => readListed(entry) ?? [])
  const names = (wanted: (model: Listed) => boolean) => [...new Set(listed.filter(wanted).map(({ id }) => id))].sort((one, other) => one.localeCompare(other, 'en', { numeric: true }))
  const models = names(({ reads }) => reads)
  return { address, models, searchModels: names(({ isForSearch }) => isForSearch), suggested: suggestedOf(models) }
}

function readListed(entry: unknown): Listed | null {
  const { id, kind, type, enabled, available, architecture } = (entry ?? {}) as Record<string, unknown>
  if (typeof id !== 'string' || !/^\S{1,200}$/.test(id) || enabled === false || available === false) return null
  const said = [kind, type].find((value) => typeof value === 'string' && /^(chat|embeddings?|image|audio|video)$/i.test(value)) as string | undefined
  const inputs = (architecture as { input_modalities?: unknown } | null | undefined)?.input_modalities
  const seesPictures = !Array.isArray(inputs) || inputs.includes('image')
  const isForSearch = said ? /^embed/i.test(said) : forSearch.test(id)
  return { id, isForSearch, reads: !isForSearch && seesPictures && (!said || /^chat$/i.test(said)) && !notForReading.test(id) }
}

function suggestedOf(models: string[]): string {
  if (models.length === 1) return models[0]
  for (const family of smallAndSeeing) {
    const [newest] = models.filter((id) => family.test(id)).sort((one, other) => compareVersions(versionOf(other, family), versionOf(one, family)) || one.length - other.length)
    if (newest) return newest
  }
  return ''
}

function versionOf(id: string, family: RegExp): number[] {
  const at = id.search(family)
  return (id.slice(at).match(/\d+/g) ?? []).map(Number).filter((part) => part < 1000)
}

function compareVersions(one: number[], other: number[]): number {
  for (let at = 0; at < Math.max(one.length, other.length); at++) {
    const difference = (one[at] ?? 0) - (other[at] ?? 0)
    if (difference) return difference
  }
  return 0
}
