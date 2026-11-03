export type SiteAgentErrorCode = 'SITE_AGENT_UNAVAILABLE' | 'SITE_AGENT_SCOPE_REQUIRED'
  | 'SITE_AGENT_TEACHER_REQUIRED' | 'SITE_AGENT_PAGE_CHANGED' | 'SITE_AGENT_RATE_LIMIT'
  | 'SITE_AGENT_MODEL_INVALID' | 'SITE_AGENT_ROUTE_UNSUPPORTED' | 'SITE_AGENT_ROUND_ABANDONED'
export class SiteAgentError extends Error {
  constructor(public readonly code: SiteAgentErrorCode, message: string) { super(message) }
}
