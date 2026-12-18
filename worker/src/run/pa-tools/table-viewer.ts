import { isSelectedTeam, isTeamGuest } from '@nessie/db'
import { canModifyProject } from '@nessie/team-admin'
import { resolveTableViewerForUser, type TableActor, type TableViewer } from '@nessie/team-data'
import { unattendedAgentTableViewer } from '@nessie/team-data/tools'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveActingMember, resolveEffectiveUserId, resolveRunTeamId } from './access.js'

/*
 * The `TableViewer` of an agent's run
 * (docs/plans/2026-11-17-team-databases/access-and-agents.md → "An agent's run"):
 *
 * - a person live in the run: what that person may, in the run's team, through
 *   the person's own resolver with their current admin role;
 * - nobody live (a schedule, a trigger, ticket work, one agent asking
 *   another): the team's tables, and a project's tables when the run's room
 *   is in that project, never another project's; work a guest asked for
 *   reaches no table of the whole team's.
 *
 * The actor is always the agent: what it changes is recorded as the agent's,
 * with its run, and making a project's table the whole team's stays a
 * person's, in Table settings.
 */

export const tableViewerForRun = async (context: BuiltinToolRuntimeContext): Promise<TableViewer> => {
  const organizationId = String(context.channel.organizationId)
  const teamId = resolveRunTeamId(context)
  if (!isSelectedTeam(teamId)) throw new Error('This run is in no team, so there are no tables to reach.')
  const actor: TableActor = { kind: 'agent', agentId: context.agentId, runId: context.run.id }
  const livePerson = context.run.interactive === true ? resolveEffectiveUserId(context) : null
  if (livePerson) {
    const member = await resolveActingMember(context)
    const person = await resolveTableViewerForUser(context.prisma, {
      organizationId, teamId: member.teamId, userId: member.userId, isOrganizationAdmin: member.isOrganizationAdmin,
    }, { canModifyProject: (_reader, viewer, projectId) => canModifyProject(context.prisma, viewer, projectId) })
    return { ...person, actor, mayWidenProject: async () => false }
  }
  const asker = resolveEffectiveUserId(context)
  return {
    ...unattendedAgentTableViewer({ teamId, organizationId, agentId: context.agentId, runId: context.run.id,
      roomProjectId: context.channel.projectId ?? null }),
    ...(asker ? { readsTeam: async () => !(await isTeamGuest(context.prisma, { teamId, userId: asker })) } : {}),
  }
}
