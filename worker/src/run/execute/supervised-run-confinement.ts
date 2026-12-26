import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { AuthorizedActionContext, ToolCategoryId } from '@nessie/schemas'
import { readMemberSupervision } from '@nessie/team-admin'

import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import type { McpToolset } from '../mcp-toolset.js'
import { summarizeToolInput } from '../tool-util.js'

/*
 * What an agent working for a supervised member may hold
 * (docs/standards/member-supervision.md → "What a supervised member may not
 * do"). A run works for the person it acts for — its effective user, or the
 * person who asked — in the run's own team; when that person is supervised
 * there, the run holds:
 *
 * - no tool of a category that reaches people or places outside the team:
 *   email (the person's and the agent's own mailbox), calls and telephone,
 *   Clients and its outreach, public comments and newsletters, and the
 *   browser — except the tools that declare they only read a calendar
 *   (`calendarRead`), so their agents can still read the person's own
 *   calendar and the team's week;
 * - no tool of the `apps` category, since a supervised member connects no app
 *   or account, and no tool that designs an agent (`identityDelegatedOnly`:
 *   creating, rewriting or restyling one), since they hire and edit none;
 * - no connector toolset at all: a connector's tools carry no category, so
 *   they are not offered rather than guessed at.
 *
 * Decided by the category each tool declares and the flag it carries, never
 * by its name, so a new email or browser tool is withheld the day it is added.
 * Run setup decides it once (`runWorksForSupervisedMember`) and keeps it on the
 * run context; the same set is withheld from the run's catalogue and refused
 * per call from that answer.
 */

export const SUPERVISED_MEMBER_WITHHELD_CATEGORIES: ReadonlySet<ToolCategoryId> = new Set([
  'agent-mailbox',
  'apps',
  'browser',
  'calls',
  'clients',
  'email-calendar',
  'newsletter',
  'social',
] as const satisfies readonly ToolCategoryId[])

export const SUPERVISED_MEMBER_WITHHELD_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS
    // A tool that declares it only reads a calendar stays: a supervised
    // member's agents can read their own calendar and the team's week.
    .filter((tool) => (SUPERVISED_MEMBER_WITHHELD_CATEGORIES.has(tool.category) && tool.calendarRead !== true)
      || tool.identityDelegatedOnly === true
      || tool.personalConnectorDiscovery === true
      || tool.agentManagement === true)
    .map((tool) => tool.id),
)

const REFUSAL = 'The person you are working for is supervised in this team, so this conversation cannot '
  + 'read or send email, change a calendar, make calls, reach customers, use the browser, connect apps or '
  + 'change agents. Say that a supervisor can do it, and offer to help them ask.'

type RunPerson = {
  actorContext: Pick<AuthorizedActionContext, 'actionContext' | 'actor'>
  organizationId: string
  /** The run's team (`resolveRunTeamId`). */
  teamId: string
}

/** Whether the person this run works for is supervised in the run's team. */
export const runWorksForSupervisedMember = async (prisma: PrismaClient, run: RunPerson): Promise<boolean> => {
  const userId = effectiveUserIdOfActor(run.actorContext)
  if (!userId) return false
  return (await readMemberSupervision(prisma, {
    organizationId: run.organizationId, teamId: run.teamId, userId,
  })) !== null
}

/**
 * Why this run may not call this tool, or null: a withheld tool, on a run that
 * setup found to be working for a supervised member (`RunContext.supervisedMember`).
 */
export const supervisedRunRefusal = (toolName: string, supervisedMember: boolean | undefined): string | null =>
  supervisedMember === true && SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(toolName) ? REFUSAL : null

/** A supervised member's run builds no connector toolset; a call that names one is refused. */
export const supervisedMemberMcpToolset = (): McpToolset => ({
  dispatch: async (_exposedName, args) => ({ inputSummary: summarizeToolInput(args), output: REFUSAL, success: false }),
  entries: [],
  managedResearchToolNames: new Set(),
  timeoutErrorFor: () => null,
})
