// Member agent rules cache keys (docs/standards/member-agent-rules.md). Every
// key names the team it was read in, because a member's rules are one
// team's; the rules every keys.ts answers to are in src/lib/query-keys.ts.

export const memberRulesKeys = {
  all: ['member-rules'] as const,
  guidance: (teamId: string, userId: string) => ['member-rules', teamId, 'member', userId, 'guidance'] as const,
  supervisedGuidance: (teamId: string) => ['member-rules', teamId, 'supervised-guidance'] as const,
  hours: (teamId: string, userId: string) => ['member-rules', teamId, 'member', userId, 'hours'] as const,
  ownHours: (teamId: string) => ['member-rules', teamId, 'own-hours'] as const,
  allowedAgents: (teamId: string, userId: string) => ['member-rules', teamId, 'member', userId, 'allowed-agents'] as const,
}
