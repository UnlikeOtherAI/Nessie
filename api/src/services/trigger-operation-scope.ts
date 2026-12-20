import { Prisma, type AgentTrigger } from '@prisma/client'
import {
  agentInTeamWhere, channelInTeamWhere, selectedTeamIdOf, workflowInstallationInTeamWhere, type TeamViewer,
} from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentTriggerScopeWhere, type AgentTriggerScope } from '@nessie/team-admin'
import { ownManualStartDeliveryWhere } from './manual-start-visibility.js'

export type TriggerWriteOperationScope = AgentTriggerScope & { includeRetiredMailbox?: never } & (
  | { teamId?: never }
  | { teamId: string; viewerUserId: string | null }
)
export type TriggerOperationScope = TriggerWriteOperationScope | AgentTriggerScope & {
  teamId: string; viewerUserId: string | null; includeRetiredMailbox: true
}

export const triggerOperationScope = (actor: AuthorizedActionContext, triggerId: string) => ({
  organizationId: actor.tenant.organizationId,
  triggerId,
  teamId: selectedTeamIdOf(actor.tenant),
  viewerUserId: actor.actor.actorType === 'user' ? actor.actor.actorId : null,
})

export type TriggerDefinition = Pick<AgentTrigger, 'agentId' | 'workflowInstallationId' | 'config' |
  'targetChannelId' | 'targetThreadId' | 'signingSecret' | 'eventName' | 'scopeRef' | 'type' | 'launchRevision'>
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
  launchRevision: definition.launchRevision,
  config: { equals: definition.config === null ? Prisma.JsonNull : definition.config as Prisma.InputJsonValue },
})

export const triggerRevisionWhere = (revision: TriggerRevision): Prisma.AgentTriggerWhereInput => ({
  ...triggerDefinitionWhere(revision),
  enabled: revision.enabled,
  status: revision.status,
  healthRevision: revision.healthRevision,
})

const triggerInTeamWhere = (
  organizationId: string,
  teamId: string,
  viewer: TeamViewer,
): Prisma.AgentTriggerWhereInput => ({
  OR: [
    { agent: agentInTeamWhere(teamId, viewer) },
    // System and legacy unplaced agents are scoped through their trigger's room.
    { agent: { teamId: null }, OR: [
      { targetChannel: { is: channelInTeamWhere(teamId, viewer) } },
      { targetChannelId: null, targetThread: { is: { channel: channelInTeamWhere(teamId, viewer) } } },
    ] },
    { workflowInstallation: workflowInstallationInTeamWhere(teamId) },
    // A private manual start receipt for a system/global agent carries no room
    // on the trigger row itself; its team boundary is the caller's own receipt.
    ...(viewer ? [{
      type: 'manual' as const,
      deliveries: { some: ownManualStartDeliveryWhere({ organizationId, teamId, userId: viewer }) },
    }] : []),
  ],
})

const triggerViewerWhere = (scope: TriggerOperationScope): Prisma.AgentTriggerWhereInput => {
  const ordinary = agentTriggerScopeWhere(scope)
  if (!scope.teamId || !scope.includeRetiredMailbox) return ordinary
  // The caller must verify the live mailbox grant before using this read-only scope.
  return { OR: [ordinary, { AND: [
    agentTriggerScopeWhere({ triggerId: scope.triggerId, organizationId: scope.organizationId }, true),
    { config: { path: ['mailboxRouting', 'teamId'], equals: scope.teamId } },
  ] }] }
}

/** The caller's team and visibility are part of the statement that reads or changes the row. */
export const triggerOperationWhere = (
  scope: TriggerOperationScope,
  ...predicates: Prisma.AgentTriggerWhereInput[]
): Prisma.AgentTriggerWhereInput => ({
  id: scope.triggerId,
  AND: [
    triggerViewerWhere(scope),
    ...(scope.teamId ? [triggerInTeamWhere(scope.organizationId, scope.teamId, scope.viewerUserId)] : []),
    ...predicates,
  ],
})

/** Abort the transaction when the admitted definition changed before the write. */
export class TriggerOperationChanged extends Error {}
