export const specialistTeamKeys = {
  all: ['specialist-teams'] as const,
  graph: (agentId: string, revision?: string, rootRunId?: string) =>
    ['specialist-teams', agentId, 'graph', revision, rootRunId] as const,
  candidates: (agentId: string) => ['specialist-teams', agentId, 'candidates'] as const,
  templates: (agentId: string) => ['specialist-teams', agentId, 'templates'] as const,
}
