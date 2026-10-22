import { ApiClientError } from '@nessie/client-core'

export type SiteAgentFailure = 'credits' | 'access' | 'service' | 'connection'
/** Only the API's authoritative credit refusal enables funding recovery. A 502 is never a balance. */
export const siteAgentFailure = (error: unknown): SiteAgentFailure => {
  if (!(error instanceof ApiClientError)) return 'connection'
  if (error.status === 402 && error.code === 'CREDITS_EXHAUSTED') return 'credits'
  if (error.status === 401 || error.code === 'SITE_AGENT_SCOPE_REQUIRED') return 'access'
  return 'service'
}
