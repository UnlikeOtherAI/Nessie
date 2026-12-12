import { canModifyProject, deleteProject } from '@nessie/team-admin'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { z } from 'zod'

import { resolveDelegatedRequesterUserId, resolveIdentityDelegatedToolIds,
  runDelegatesToRequestingPerson } from '../delegated-identity.js'
import { emitWorkerAuditEvent } from '../execute/policy.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

const inputSchema = z.object({ projectId: z.string().uuid() })

/** Same project modifier predicate, deletion transaction and blocks as DELETE /api/v1/tasks/projects/:id. */
export const runProjectDeleteTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>, deps?: ResolveLiveEntitlementsDeps,
): Promise<ToolExecutionResult> => {
  const args = inputSchema.parse(input)
  const requester = resolveDelegatedRequesterUserId({ interactive: context.run.interactive,
    actorType: context.actorContext.actor.actorType, actorId: context.actorContext.actor.actorId,
    effectiveUserId: context.actorContext.actionContext.effectiveUserId })
  const facts = { agentKind: context.agentKind, systemSlug: context.runContext?.agent.systemSlug,
    systemChannelType: context.channel.systemChannelType, dmKey: context.runContext?.channel.dmKey,
    organizationId: context.channel.organizationId }
  const privateDelegate = context.agentKind === 'personal_assistant'
    ? runDelegatesToRequestingPerson(facts)
    : resolveIdentityDelegatedToolIds(facts, requester).has('project_delete')
  if (!requester || !privateDelegate) {
    throw new Error('Project deletion requires the requesting person’s live turn in their private assistant conversation.')
  }
  const member = await resolveLiveActingMember(context, deps)
  if (!await canModifyProject(context.prisma, member, args.projectId)) throw new Error('Project not found.')
  const result = await deleteProject(context.prisma, { organizationId: member.organizationId,
    projectId: args.projectId, actorUserId: member.userId })
  if (result.kind === 'deleted') {
    await emitWorkerAuditEvent(context.prisma, member.actorContext, { action: 'project.deleted',
      outcome: 'success', resourceId: args.projectId, resourceType: 'project',
      tenantOverride: { organizationId: member.organizationId, teamId: member.teamId, projectId: args.projectId } })
  }
  return { toolName: 'project_delete', inputSummary: `projectId=${args.projectId}`,
    outputPreview: JSON.stringify(result) }
}
