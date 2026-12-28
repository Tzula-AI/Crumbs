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
  private refreshing: { usedToken: string; accessToken: Promise<string> } | null = null

  constructor(
    private readonly fetcher: typeof fetch,
    private readonly settings: SettingsStore,
    private readonly ended: () => void
  ) {}

  async accessToken(refusedToken = ''): Promise<string> {
    const account = this.settings.chatGptAccount()
    if (!account?.accessToken && !account?.refreshToken) throw new Error(signInAgainError)
    const { accessToken, refreshToken, expiresAt, renewsAfter = 0 } = account
    const isUsable = accessToken !== '' && accessToken !== refusedToken && expiresAt > Date.now()
    const isDue = expiresAt <= Date.now() + refreshMarginMs && renewsAfter <= Date.now()
    if (isUsable && (!isDue || !refreshToken)) return accessToken
    if (!refreshToken) {
      this.end(refreshToken)
      throw new Error(signInAgainError)
    }

    if (this.refreshing?.usedToken !== refreshToken) {
      const refreshing = { usedToken: refreshToken, accessToken: this.refresh(account) }
      this.refreshing = refreshing
      const forget = () => {
        if (this.refreshing === refreshing) this.refreshing = null
      }
      refreshing.accessToken.then(forget, forget)
    }
    return this.refreshing.accessToken.catch((error: unknown) => {
      if (isUsable && error instanceof TemporaryError) return accessToken
      throw error
    })
  }

  async chooseModelAgain(signal: AbortSignal): Promise<string> {
    const model = await chooseModel(this.fetcher, await this.accessToken(), signal)
    const account = this.settings.chatGptAccount()
    if (account) this.settings.changeChatGptAccount(account.refreshToken, { model })
    return model
  }

  async keepAlive(): Promise<void> {
    const account = this.settings.chatGptAccount()
    if (account?.accessToken && account.refreshToken) await this.accessToken().catch(() => undefined)
  }

  private end(refreshToken: string): void {
    this.settings.changeChatGptAccount(refreshToken, { accessToken: '', refreshToken: '' })
    this.ended()
  }

  async idle(): Promise<void> {
    await this.refreshing?.accessToken.catch(() => undefined)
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
      this.settings.changeChatGptAccount(account.refreshToken, tokens)
      return tokens.accessToken
    }
    if (hasLostPlan || endedSessionCodes.includes(errorCodeOf(reply))) {
      this.end(account.refreshToken)
      throw new Error(signInAgainError)
    }
    throw new TemporaryError('ChatGPT could not be reached. Try again.')
  }
}
