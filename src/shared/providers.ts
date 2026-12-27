export type AiProvider = 'anthropic' | 'openai' | 'openrouter' | 'other' | 'private'

export type SignInProvider = 'openai' | 'openrouter'

export interface AccountAccess {
  buttonLabel: string
  model: string
  embedModel: string
  usagePage: string
}

export interface ProviderPreset {
  name: string
  baseUrl: string
  model: string
  embedModel: string
  keyPage: string
  account?: AccountAccess
}

export const providerPresets: Record<Exclude<AiProvider, 'other' | 'private'>, ProviderPreset> = {
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-haiku-5-5',
    embedModel: '',
    keyPage: 'https://platform.claude.com/settings/keys'
  },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    embedModel: 'text-embedding-3-small',
    keyPage: 'https://platform.openai.com/api-keys',
    account: {
      buttonLabel: 'Continue with ChatGPT',
      model: 'gpt-6-luna',
      embedModel: '',
      usagePage: 'https://chatgpt.com/settings/usage'
    }
  },
  openrouter: {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-haiku-5.5',
    embedModel: 'openai/text-embedding-3-small',
    keyPage: 'https://openrouter.ai/settings/keys',
    account: {
      buttonLabel: 'Continue with OpenRouter',
      model: 'anthropic/claude-haiku-5.5',
      embedModel: 'openai/text-embedding-3-small',
      usagePage: 'https://openrouter.ai/activity'
    }
  }
}
