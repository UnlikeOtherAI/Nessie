const prefix = 'https://www.googleapis.com/auth/'
export const analyticsFullScopes = ['analytics.manage.users', 'analytics.chatbot.read'].map(scope => prefix + scope)

/** Older GA4 connections predate edit consent. Their existing reports remain available. */
export function analyticsCredential(secret: string): { token: string; scopes: Set<string>; legacy: boolean } {
  if (!secret.startsWith('{')) return { token: secret, scopes: new Set(['analytics.readonly']), legacy: true }
  try {
    const value: unknown = JSON.parse(secret)
    if (value && typeof value === 'object' && 'token' in value && typeof value.token === 'string'
      && 'analyticsScopes' in value && Array.isArray(value.analyticsScopes)) {
      return { token: value.token, legacy: false, scopes: new Set(value.analyticsScopes.flatMap((scope: unknown) =>
        typeof scope === 'string' && scope.startsWith(prefix) ? [scope.slice(prefix.length)] : [])) }
    }
  } catch { /* Invalid envelopes carry no useable credential. */ }
  return { token: '', scopes: new Set(), legacy: false }
}
