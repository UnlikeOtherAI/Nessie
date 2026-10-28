/** One facade cache family; invalidation reaches every active child in its admitted QueryClient. */
export const siteAgentKeys = {
  all: ['site-agents'] as const,
  installations: () => [...siteAgentKeys.all, 'installations'] as const,
  list: (teamId: string) => [...siteAgentKeys.installations(), teamId, 'list'] as const,
  detail: (teamId: string, id: string) => [...siteAgentKeys.installations(), teamId, id] as const,
  hostIdentity: (id: string) => [...siteAgentKeys.all, 'host-identity', id] as const,
  pilot: () => [...siteAgentKeys.all, 'pilot'] as const,
  embed: (publicId: string, hostOrigin?: string | null) =>
    [...siteAgentKeys.all, 'embed', publicId, hostOrigin ?? null] as const,
}
