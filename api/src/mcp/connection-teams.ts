import type { AgentAccessScope } from '@prisma/client'
import type { ConfigurableTeamSection } from '@nessie/schemas'
import { z, type ZodTypeAny } from 'zod'

import type { AgentConnectionTeam } from '../services/mcp-agent/agent-teams.js'
import type { SkillEvalArm } from './skill-eval.js'
import type { McpToolContext, McpToolDefinition } from './tool-context.js'

/**
 * Which of a connection's teams a tool call runs in.
 *
 * A connection approved in one team behaves exactly as before: its tools take
 * no team. One that reaches several requires a `teamId` on every workspace call, and a
 * call without one is refused rather than defaulted — a ticket written into
 * the wrong team is worse than a call the model has to repeat, and the
 * refusal names `nessie_team_list`, which says what to pass.
 */

export type McpTeamAccessMode = 'all' | 'selected' | 'fixed'

export type McpConnection = {
  /**
   * The tool context in one team, after the person's access to it was proved
   * again for this call. `null` is a connection approved with no team, which
   * runs as it always did.
   */
  contextIn: (team: AgentConnectionTeam | null, section: ConfigurableTeamSection | null) =>
    Promise<{ context: McpToolContext } | McpRefusal>
  teams: AgentConnectionTeam[]
  teamAccess?: McpTeamAccessMode
  listTeams?: () => Promise<AgentConnectionTeam[]>
  resourceOrigin?: string
  pathTeamId?: string
  requireTeamId?: boolean
  /** Whether this deployment enables the Tables section and tools (`NESSIE_TEAM_DATA`). */
  tablesEnabled?: boolean
  /**
   * The scopes the credential holds, so the section list can say which a
   * section needs and this connection lacks. Every tool still checks its own.
   */
  scopes: readonly AgentAccessScope[]
  /** Wraps each tool a call runs, to record it. Set for another product's calls (`product-delegation/audit.ts`). */
  runTool?: (context: McpToolContext, tool: McpToolDefinition, args: Record<string, unknown>,
    run: () => Promise<unknown>) => Promise<unknown>
  /** An evaluation arm, on a local evaluation stack only (`./skill-eval.ts`). Absent on every other connection. */
  skillEvalArm?: SkillEvalArm
}

export type McpRefusal = { code: string; error: string; teams?: TeamSummary[] }

type TeamSummary = { id: string; name: string }

const summaries = (teams: AgentConnectionTeam[]): TeamSummary[] =>
  teams.map((team) => ({ id: team.publicId ?? team.teamId, name: team.name }))

// Keep one schema as membership changes. Admission decides whether omission is ambiguous.
export const teamIdInput = (): Record<string, ZodTypeAny> => ({
  teamId: z.string().min(1).max(256).optional().describe('A team id from nessie_team_list. Required when several teams are connected or all teams are enabled.'),
})

export const selectConnectionTeam = (
  teams: AgentConnectionTeam[],
  teamId: unknown,
): { team: AgentConnectionTeam | null } | McpRefusal => {
  if (typeof teamId === 'string') {
    const team = teams.find((candidate) =>
      (candidate.publicId ?? candidate.teamId) === teamId || candidate.teamId === teamId)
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

export const teamListTool = (teams: AgentConnectionTeam[], teamAccess?: McpTeamAccessMode) => ({
  description:
    'List the teams this connection reaches. Each team keeps its own projects, boards, documents and '
    + 'customers; when there is more than one, every other tool takes the `teamId` of the team it '
    + 'acts in.',
  name: 'nessie_team_list',
  title: 'List connected teams',
  run: () => ({
    ...(teamAccess ? { teamAccess } : {}),
    teams: teams.map((team) => ({ home: team.home, id: team.publicId ?? team.teamId, name: team.name })),
  }),
})
