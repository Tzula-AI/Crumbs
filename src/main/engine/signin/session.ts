import { signInAgainError, type ChatGptAccount, type SettingsStore } from '../settings'
import { TemporaryError } from '../worker'
import { planScope, readTokens, resource, revokeUrl, tokenUrl } from './chatgpt'
import { chooseModel } from './models'
import { errorCodeOf, requestJson } from './request'

const refreshMarginMs = 5 * 60_000
const revokeTimeoutMs = 5000
const maxRevokeTries = 2
const endedSessionCodes = [
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused'
]

export class ChatGptSession {
  private refreshing: Promise<string> | null = null

  constructor(
    private readonly fetcher: typeof fetch,
    private readonly settings: SettingsStore,
    private readonly ended: () => void
  ) {}

  async accessToken(refusedToken = ''): Promise<string> {
    const account = this.settings.chatGptAccount()
    if (!account?.refreshToken) throw new Error(signInAgainError)
    const { accessToken, expiresAt } = account
    const isUsable = accessToken !== refusedToken && expiresAt > Date.now()
    if (isUsable && expiresAt > Date.now() + refreshMarginMs) return accessToken

    this.refreshing = this.refresh(account).finally(() => {
      this.refreshing = null
    })
    return this.refreshing.catch((error: unknown) => {
      if (isUsable && error instanceof TemporaryError) return accessToken
      throw error
    })
  }

  async chooseModelAgain(signal: AbortSignal): Promise<string> {
    const model = await chooseModel(this.fetcher, await this.accessToken(), signal)
    const account = this.settings.chatGptAccount()
    if (account) this.settings.replaceChatGptAccount(account.refreshToken, { ...account, model })
    return model
  }

  async idle(): Promise<void> {
    await this.refreshing?.catch(() => undefined)
  }

  async revoke({ clientId, refreshToken }: ChatGptAccount): Promise<void> {
    if (!refreshToken) return
    for (let attempt = 0; attempt < maxRevokeTries; attempt++) {
      try {
        await requestJson(this.fetcher, revokeUrl, {
          timeoutMs: revokeTimeoutMs,
          form: { token: refreshToken, token_type_hint: 'refresh_token', client_id: clientId }
        })
        return
      } catch {}
    }
  }

  private async refresh(account: ChatGptAccount): Promise<string> {
    const { status, reply } = await requestJson(this.fetcher, tokenUrl, {
      form: {
        grant_type: 'refresh_token',
        client_id: account.clientId,
        refresh_token: account.refreshToken,
        resource
      }
    })
    const tokens = status === 200 ? readTokens(reply) : null
    const hasLostPlan = typeof reply.scope === 'string' && !reply.scope.split(' ').includes(planScope)
    if (tokens && !hasLostPlan) {
      this.settings.replaceChatGptAccount(account.refreshToken, { ...account, ...tokens })
      return tokens.accessToken
    }
    if (hasLostPlan || endedSessionCodes.includes(errorCodeOf(reply))) {
      this.settings.replaceChatGptAccount(account.refreshToken, { ...account, accessToken: '', refreshToken: '' })
      this.ended()
      throw new Error(signInAgainError)
    }
    throw new TemporaryError('ChatGPT could not be reached. Try again.')
  }
}
