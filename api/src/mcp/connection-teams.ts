import { z, type ZodTypeAny } from 'zod'

import type { AgentConnectionTeam } from '../services/mcp-agent/agent-teams.js'
import type { McpToolContext } from './tool-context.js'

/**
 * Which of a connection's teams a tool call runs in.
 *
 * A connection approved in one team behaves exactly as before: its tools take
 * no team. One that reaches several makes every tool take a `teamId`, and a
 * call without one is refused rather than defaulted — a ticket written into
 * the wrong team is worse than a call the model has to repeat, and the
 * refusal names `nessie_team_list`, which says what to pass.
 */

export type McpConnection = {
  /**
   * The tool context in one team, after the person's access to it was proved
   * again for this call. `null` is a connection approved with no team, which
   * runs as it always did.
   */
  contextIn: (team: AgentConnectionTeam | null) => Promise<{ context: McpToolContext } | McpRefusal>
  teams: AgentConnectionTeam[]
  /** Tables are on in this deployment (`NESSIE_TEAM_DATA`); off or absent, the table tools are not listed. */
  tablesEnabled?: boolean
}

export type McpRefusal = { code: string; error: string; teams?: TeamSummary[] }

type TeamSummary = { id: string; name: string }

const summaries = (teams: AgentConnectionTeam[]): TeamSummary[] =>
  teams.map((team) => ({ id: team.teamId, name: team.name }))

/** The `teamId` every tool takes on a connection that reaches more than one team. */
export const teamIdInput = (teams: AgentConnectionTeam[]): Record<string, ZodTypeAny> =>
  teams.length > 1
    ? {
      teamId: z.string().uuid().describe(
        'The team this call runs in; one of nessie_team_list. Data never crosses teams in one call.',
      ),
    }
    : {}

export const selectConnectionTeam = (
  teams: AgentConnectionTeam[],
  teamId: unknown,
): { team: AgentConnectionTeam | null } | McpRefusal => {
  if (typeof teamId === 'string') {
    const team = teams.find((candidate) => candidate.teamId === teamId)
    if (team) return { team }
    return {
      code: 'TEAM_NOT_CONNECTED',
      error: 'That team is not one this connection reaches. Use an id from nessie_team_list.',
      teams: summaries(teams),
    }
  }
  if (teams.length <= 1) return { team: teams[0] ?? null }
  return {
    code: 'TEAM_REQUIRED',
    error: 'This connection reaches more than one team. Name the one this call is for with `teamId`.',
    teams: summaries(teams),
  }
}

export const teamListTool = (teams: AgentConnectionTeam[]) => ({
  description:
    'List the teams this connection reaches. Each team keeps its own projects, boards, documents and '
    + 'customers; when there is more than one, every other tool takes the `teamId` of the team it '
    + 'acts in.',
  name: 'nessie_team_list',
  title: 'List connected teams',
  run: () => ({
    teams: teams.map((team) => ({ home: team.home, id: team.teamId, name: team.name })),
  }),
})
