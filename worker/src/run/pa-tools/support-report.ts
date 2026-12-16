import { agentBoundProjectWhere } from '@nessie/db'
import { commsEndpointAudienceWhere, isLiveCommsTeamMember } from '@nessie/runtime'
import { canActorEditProjectBoards, handleSupportReport, SupportUnavailable } from '@nessie/team-admin'
import { CLIENTS_REPLY_PURPOSE, internalEventByPurpose, SUPPORT_INTAKE, SupportReportSchema } from '@nessie/schemas'
import { assertRunWriteReleasable } from '../execute/requester-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { agentClientChannels, agentConversation, stampClientsRead,
  type ChannelChecks } from './clients-conversations.js'
import { assertProjectWriteDestination, result } from './ticket-context.js'

export const runSupportReport = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => {
  const { actorContext: actor, agentId, prisma } = context
  const purpose = actor.actionContext.purpose
  const teamId = resolveRunTeamId(context)
  if (!context.consumedSources || purpose === CLIENTS_REPLY_PURPOSE || internalEventByPurpose(purpose)
    || !context.run.interactive || !context.channel.projectId) throw new SupportUnavailable()
  const report = SupportReportSchema.parse(input)
  const checks: ChannelChecks = new Map()
  const channels = await agentClientChannels(context, 'write', false, checks)
  const target = await agentConversation(context, channels, report.conversationId, { messageId: report.messageId })
  stampClientsRead(context, [target.channel])
  const organizationId = context.channel.organizationId
  const projectId = context.channel.projectId
  if (report.action === 'dismiss') {
    await assertRunWriteReleasable(context, { toolName: SUPPORT_INTAKE,
      surface: 'Support notes', outcome: 'nothing saved' })
  } else if (report.action !== 'compare') await assertProjectWriteDestination(context, { projectId, organizationId })
  const output = await handleSupportReport(prisma, { actor, teamId, admission: context.humanAuthorityAdmission,
    origin: { kind: 'agent', agentId, runId: context.run.id },
    authorize: async (tx, destination, endpoints) => {
      if (destination !== projectId || !await tx.project.count({
        where: { id: projectId, organizationId, ...agentBoundProjectWhere(agentId, teamId) },
      })) return false
      const agent = await tx.agent.findFirst({ where: { id: agentId, organizationId, teamId, deletedAt: null,
        agentKind: 'shared' }, select: { toolPolicy: true } })
      if ((agent?.toolPolicy as Record<string, unknown> | null)?.[SUPPORT_INTAKE] !== true) return false
      if (actor.actor.actorType === 'user') {
        const userId = actor.actor.actorId
        if (!await isLiveCommsTeamMember(tx, { organizationId, teamId, userId,
          uoaTeamRoles: actor.actionContext.uoaTeamRoles })
          || !await canActorEditProjectBoards(tx, actor, projectId)) return false
        const ids = [...new Set(endpoints)]
        if (await tx.commsEndpoint.count({ where: { organizationId, teamId, id: { in: ids },
          AND: [commsEndpointAudienceWhere(userId), { OR: [{ audience: 'team' },
            { grants: { some: { userId, role: { in: ['manager', 'responder'] } } } }] }] } }) !== ids.length) {
          return false
        }
      } else if (actor.actor.actorType !== 'agent') return false
      for (const endpointId of endpoints) if (!await checks.get(endpointId)?.(tx)) return false
      return true
    },
  }, report)
  context.consumedSources.add({ scopeType: 'project', scopeId: projectId })
  return result(SUPPORT_INTAKE, report.action, JSON.stringify(output))
}
