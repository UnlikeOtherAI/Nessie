const root = ['kelpie'] as const

/** Account changes never reuse another person's or selected team's inventory. */
export const kelpieKeys = {
  all: root,
  devices: (organizationId?: string, userId?: string, teamId?: string) =>
    [...root, 'devices', organizationId, userId, teamId] as const,
  jobs: (organizationId?: string, userId?: string, teamId?: string, threadId?: string) =>
    [...root, 'jobs', organizationId, userId, teamId, threadId] as const,
}
