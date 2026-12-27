import { providerPresets } from '@shared/providers'
import { errorCodeOf, requestJson } from './request'

const preferredModel = providerPresets.openai.account!.model
const sizes = [/\bnano\b/, /\b(luna|mini)\b/, /\bterra\b/, /\bsol\b/, /\bastra\b/]
const oversized = /\b(pro|max|cyber)\b/

export async function chooseModel(fetcher: typeof fetch, accessToken: string, signal: AbortSignal): Promise<string> {
  const { status, reply } = await requestJson(fetcher, `${providerPresets.openai.baseUrl}/models`, {
    signal,
    bearer: accessToken
  })
  if (status !== 200) {
    throw new Error(
      status === 403 || errorCodeOf(reply) === 'subscription_sharing_user_not_eligible'
        ? 'This ChatGPT account can not be used in other apps. Use a key instead.'
        : 'ChatGPT did not finish the sign-in. Try again.'
    )
  }
  const model = smallestSuitable(Array.isArray(reply.models) ? reply.models : [])
  if (!model) throw new Error('This ChatGPT account has no model that Crumbs can use.')
  return model
}

function smallestSuitable(models: unknown[]): string {
  const slugs = models.flatMap((model) => {
    const { slug, visibility, input_modalities: inputs } = (model ?? {}) as Record<string, unknown>
    const readsPictures = !Array.isArray(inputs) || inputs.includes('image')
    return typeof slug === 'string' && slug && visibility === 'list' && readsPictures ? [slug] : []
  })
  if (slugs.includes(preferredModel)) return preferredModel
  const [smallest] = slugs
    .map((slug) => {
      const size = sizes.findIndex((pattern) => pattern.test(slug))
      return { slug, size: oversized.test(slug) ? sizes.length + 1 : size < 0 ? sizes.length : size }
    })
    .sort((one, other) => one.size - other.size)
  return smallest?.slug ?? ''
}
