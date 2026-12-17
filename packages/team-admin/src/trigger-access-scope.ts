import { agentInTeamWhere, channelInTeamWhere, triggerSetUpByWhere } from '@nessie/db'
import { Prisma } from '@prisma/client'
import { DEEP_WATER_DELIVERY_PURPOSE } from '@nessie/schemas'
import { EXPLICIT_START_DELIVERY } from './manual-trigger-delivery.js'
import { mailRoutingTriggerWhere, withoutMailRoutingTriggers } from './mail-routing-trigger-access.js'
import { personalAssistantTriggerAuthorWhere, type AgentTriggerHolder } from './personal-assistant-triggers.js'
import { visibleTriggerWhere } from './trigger-visibility.js'

// Source-bound admissions are owned by their entry points, outside configurable triggers.
const configurableTrigger: Prisma.AgentTriggerWhereInput = { OR: [
  { managedSourceKey: null },
  { NOT: { OR: [
    { managedSourceKey: { startsWith: 'interactive:' } },
    { managedSourceKey: { startsWith: 'agent-reminder:' } },
    { managedSourceKey: { startsWith: `${DEEP_WATER_DELIVERY_PURPOSE}:` } },
  ] } },
] }

export type AgentTriggerScope = {
  organizationId: string; triggerId: string; viewerUserId?: string | null; teamId?: string
}

/** Every trigger is tenant-scoped through its agent (including bound global
 * agents) or its workflow installation; never look up a caller id bare. */
export const agentTriggerScopeWhere = (
  scope: AgentTriggerScope, includeRetiredMailbox = false,
): Prisma.AgentTriggerWhereInput => ({
  id: scope.triggerId,
  crmWatchId: null,
  personalSmsAccessId: null,
  guestBookingAllocationId: null,
  admittedMailboxId: null,
  ...(includeRetiredMailbox ? {} : { retiredAt: null }),
  AND: [configurableTrigger,
    ...(includeRetiredMailbox ? [{ OR: [{ retiredAt: null },
      { config: { path: ['mailboxRouting', 'accountId'], not: Prisma.AnyNull } }] }] : []),
    ...(scope.viewerUserId === undefined ? [] : [visibleTriggerWhere(scope.viewerUserId)]),
  ],
  OR: [
    {
      agent: {
        OR: [
          { organizationId: scope.organizationId },
          { bindings: { some: { channel: { organizationId: scope.organizationId } } } },
        ],
      },
    },
    { workflowInstallation: { organizationId: scope.organizationId } },
  ],
})

/** Set up by this person, posting into a room they are still a member of (`AgentTriggerHolder.setUpByUserId`). */
const setUpByMemberWhere = (userId: string): Prisma.AgentTriggerWhereInput[] => {
  const member = { members: { some: { userId } } }
  return [triggerSetUpByWhere(userId), { OR: [
    { targetChannel: { is: member } },
    { targetChannelId: null, targetThread: { is: { channel: member } } },
  ] }]
}

/** An agent's triggers a holder may read (`resolveAgentTriggerHolder`), before any narrowing. */
export const agentTriggerHolderWhere = (
  agentId: string,
  holder: AgentTriggerHolder,
  restrictMailbox = true,
): Prisma.AgentTriggerWhereInput => ({
  deliveries: { none: { source: EXPLICIT_START_DELIVERY } },
  agentId,
  admittedMailboxId: null,
  retiredAt: null,
  crmWatchId: null,
  personalSmsAccessId: null,
  guestBookingAllocationId: null,
  AND: [configurableTrigger, ...(restrictMailbox ? [holder.mailboxRules ?? withoutMailRoutingTriggers] : []),
    holder.authorUserId === null
      ? { AND: [
        { OR: [visibleTriggerWhere(holder.viewerUserId ?? null), mailRoutingTriggerWhere] },
        ...(holder.teamId ? [{ OR: [
          { agent: agentInTeamWhere(holder.teamId) },
          { agent: { teamId: null }, OR: [
            { targetChannel: { is: channelInTeamWhere(holder.teamId) } },
            { targetChannelId: null, targetThread: { is: { channel: channelInTeamWhere(holder.teamId) } } },
          ] },
        ] }] : []),
        ...(holder.setUpByUserId ? setUpByMemberWhere(holder.setUpByUserId) : []),
      ] }
      : personalAssistantTriggerAuthorWhere(holder.authorUserId, holder.teamId)],
})
