import type { TableViewer } from '../types.js'

// The reach of an agent's run nobody is live in: the team's tables, and a
// project's tables when the run's room is in that project, never another
// project's. The actor is the agent, with its run, and making a project's
// table the whole team's stays a person's. The worker's run and an agent's
// import job both build it here, so the two cannot reach different tables.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "An agent's run"

export const unattendedAgentTableViewer = (input: {
  teamId: string
  organizationId: string
  agentId: string
  runId: string | null
  /** The project of the room the run works in, or null for a room in no project. */
  roomProjectId: string | null
}): TableViewer => ({
  teamId: input.teamId,
  organizationId: input.organizationId,
  actor: { kind: 'agent', agentId: input.agentId, runId: input.runId },
  readsProject: async (projectId) => input.roomProjectId !== null && projectId === input.roomProjectId,
  readsTeam: async () => true,
  mayWidenProject: async () => false,
})
