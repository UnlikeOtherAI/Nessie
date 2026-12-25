const root = ['policy-rules'] as const
export const policyKeys = { all: root, rules: root, page: (
  userId?: string, organizationId?: string, teamId?: string | null,
) => [...root, 'page', userId, organizationId, teamId] as const }
