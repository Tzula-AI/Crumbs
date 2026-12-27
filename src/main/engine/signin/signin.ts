import type { SignInProvider } from '@shared/providers'
import type { EngineOptions } from '../contract'
import type { SettingsStore } from '../settings'
import { signInToChatGpt } from './chatgpt'
import { signInToOpenRouter } from './openrouter'

interface SignInParts {
  fetcher: typeof fetch
  settings: SettingsStore
  openInBrowser: EngineOptions['openInBrowser']
  limitMs: number
}

export class SignIn {
  private attempt: AbortController | null = null

  constructor(private readonly parts: SignInParts) {}

  async start(provider: SignInProvider): Promise<void> {
    this.cancel()
    const attempt = new AbortController()
    this.attempt = attempt
    const timer = setTimeout(() => attempt.abort(new Error('Sign-in took too long. Try again.')), this.parts.limitMs)
    try {
      const { settings } = this.parts
      const tools = { ...this.parts, signal: attempt.signal }
      const account =
        provider === 'openai' ? await signInToChatGpt(tools) : { key: await signInToOpenRouter(tools) }
      attempt.signal.throwIfAborted()
      settings.useAccount(provider, account)
    } finally {
      clearTimeout(timer)
      if (this.attempt === attempt) this.attempt = null
    }
  }

  cancel(): void {
    this.attempt?.abort(new Error('Sign-in was cancelled.'))
  }
}
