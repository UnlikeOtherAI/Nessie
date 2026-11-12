/** Code-owned destinations also bound the legacy vendor environment keys. */
export const DEFAULT_MODEL_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  kimi: 'https://api.kimi.com/coding',
} as const

export const defaultModelBaseUrl = (provider: string): string | undefined => {
  if (provider === 'openai-compatible') return DEFAULT_MODEL_BASE_URLS.openai
  return Object.hasOwn(DEFAULT_MODEL_BASE_URLS, provider)
    ? DEFAULT_MODEL_BASE_URLS[provider as keyof typeof DEFAULT_MODEL_BASE_URLS] : undefined
}

/** Paths may select adapters on one service; scheme, host and port bind credentials. */
export const sameModelOrigin = (left: string | undefined, right: string | undefined): boolean => {
  if (!left || !right) return false
  try {
    const a = new URL(left)
    const b = new URL(right)
    return (a.protocol === 'https:' || a.protocol === 'http:')
      && !a.username && !a.password && !b.username && !b.password && a.origin === b.origin
  } catch {
    return false
  }
}

/** Custom deployment URLs need model.apiKey, never an implicit vendor key. */
export const resolveDefaultModelApiKey = (
  provider: keyof typeof DEFAULT_MODEL_BASE_URLS,
  baseUrl: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined => {
  if (!sameModelOrigin(baseUrl ?? DEFAULT_MODEL_BASE_URLS[provider], DEFAULT_MODEL_BASE_URLS[provider])) {
    return undefined
  }
  if (provider === 'openai') return env.OPENAI_CHAT_API_KEY || env.OPENAI_API_KEY || undefined
  return (provider === 'deepseek' ? env.DEEPSEEK_API_KEY : env.KIMI_API_KEY) || undefined
}
