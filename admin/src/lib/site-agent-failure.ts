import { ApiClientError } from '@nessie/client-core'
import { siteAgentRefusal, type SiteAgentFailure } from './site-agent-conversation'

export type { SiteAgentFailure }
export const siteAgentFailure = (error: unknown): SiteAgentFailure =>
  error instanceof ApiClientError ? siteAgentRefusal(error.status, error.code) : 'connection'
