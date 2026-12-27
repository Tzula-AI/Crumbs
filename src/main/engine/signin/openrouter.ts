import { providerPresets } from '@shared/providers'
import { listenForCallback, unconfirmedSignIn } from './callback'
import { untilAborted } from './chatgpt'
import { newProof, randomToken } from './proof'
import { requestJson } from './request'

interface SignInTools {
  fetcher: typeof fetch
  openInBrowser(url: string): void
  signal: AbortSignal
}

export async function signInToOpenRouter({ fetcher, openInBrowser, signal }: SignInTools): Promise<string> {
  const proof = newProof()
  const state = randomToken()
  const listener = await listenForCallback({ host: 'localhost', state, denialMayOmitState: true })
  try {
    signal.throwIfAborted()
    openInBrowser(
      `https://openrouter.ai/auth?${new URLSearchParams({
        callback_url: listener.redirectUri,
        code_challenge: proof.challenge,
        code_challenge_method: 'S256',
        state,
        key_label: 'Crumbs'
      })}`
    )
    const code = (await untilAborted(listener.answer, signal)).get('code')
    if (!code) throw new Error(unconfirmedSignIn)
    const { status, reply } = await requestJson(fetcher, `${providerPresets.openrouter.baseUrl}/auth/keys`, {
      signal,
      json: { code, code_verifier: proof.verifier, code_challenge_method: 'S256' }
    })
    if (status !== 200 || typeof reply.key !== 'string' || !/^[\x21-\x7e]+$/.test(reply.key)) {
      throw new Error('OpenRouter did not finish the sign-in. Try again.')
    }
    return reply.key
  } finally {
    listener.close()
  }
}
