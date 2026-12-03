import { Prisma, type AgentTrigger } from '@prisma/client'
import { agentInTeamWhere, channelInTeamWhere, selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentTriggerScopeWhere, type AgentTriggerScope } from '@nessie/team-admin'

export type TriggerOperationScope = AgentTriggerScope & (
  | { teamId?: never }
  | { teamId: string; viewerUserId: string | null }
)

export const triggerOperationScope = (actor: AuthorizedActionContext, triggerId: string) => ({
  organizationId: actor.tenant.organizationId,
  triggerId,
  teamId: selectedTeamIdOf(actor.tenant),
  viewerUserId: actor.actor.actorType === 'user' ? actor.actor.actorId : null,
})

export type TriggerDefinition = Pick<AgentTrigger, 'agentId' | 'workflowInstallationId' | 'config' |
  'targetChannelId' | 'targetThreadId' | 'signingSecret' | 'eventName' | 'scopeRef' | 'type'>
export type TriggerRevision = TriggerDefinition & Pick<AgentTrigger, 'enabled' | 'status' | 'healthRevision'>

export type AdmittedTriggerOperation = {
  scope: ReturnType<typeof triggerOperationScope>
  revision: TriggerRevision
}

export const triggerDefinitionWhere = (definition: TriggerDefinition): Prisma.AgentTriggerWhereInput => ({
  agentId: definition.agentId,
  workflowInstallationId: definition.workflowInstallationId,
  targetChannelId: definition.targetChannelId,
  targetThreadId: definition.targetThreadId,
  signingSecret: definition.signingSecret,
  eventName: definition.eventName,
  scopeRef: definition.scopeRef,
  type: definition.type,
  config: { equals: definition.config === null ? Prisma.JsonNull : definition.config as Prisma.InputJsonValue },
})

export const triggerRevisionWhere = (revision: TriggerRevision): Prisma.AgentTriggerWhereInput => ({
  ...triggerDefinitionWhere(revision),
  enabled: revision.enabled,
  status: revision.status,
  healthRevision: revision.healthRevision,
})

const triggerInTeamWhere = (teamId: string): Prisma.AgentTriggerWhereInput => ({
  OR: [
    { agent: agentInTeamWhere(teamId) },
    // System and legacy unplaced agents are scoped through their trigger's room.
    { agent: { teamId: null }, OR: [
      { targetChannel: { is: channelInTeamWhere(teamId) } },
      { targetChannelId: null, targetThread: { is: { channel: channelInTeamWhere(teamId) } } },
    ] },
    { workflowInstallation: workflowInstallationInTeamWhere(teamId) },
  ],
})

/** The caller's team and visibility are part of the statement that reads or changes the row. */
export const triggerOperationWhere = (
  scope: TriggerOperationScope,
  ...predicates: Prisma.AgentTriggerWhereInput[]
): Prisma.AgentTriggerWhereInput => ({
  id: scope.triggerId,
  AND: [agentTriggerScopeWhere(scope), ...(scope.teamId ? [triggerInTeamWhere(scope.teamId)] : []), ...predicates],
})

/** Abort the transaction when the admitted definition changed before the write. */
export class TriggerOperationChanged extends Error {}
