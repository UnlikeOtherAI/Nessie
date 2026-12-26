import type { PrismaClient } from '@prisma/client'
import { EMAIL_SUBSCRIBERS_SEND_TOOL_ID, type HumanAuthorityAdmission } from '@nessie/runtime'

import { resolveSubscriberRecipients, type SubscriberRecipient } from '../../control/agent-email/subscriber-recipients.js'
import { resolveEmailApprover, type EmailApproverReader } from './email-approver.js'
import { subtractImpliedScopes, type BasisScope, type ConsumedSourceSink } from './disclosure-basis.js'
import type { RunContext } from './types.js'

/*
 * Whether an agent's email to its subscribers may go without a person's Send
 * (docs/standards/agent-email-subscribers.md → "When a person reviews it").
 *
 * Every recipient is a live member of the agent's team who switched its
 * emails on, so the measure is the recipients themselves, not somebody outside
 * Nessie: what the run read may go to them only if every one of them could
 * read it in the team. Four things are implied for every recipient and nothing
 * else: the agent itself (its own documents enter every run), the team and its
 * organisation (each recipient is a member), and the room the run works in,
 * but only when every recipient can read that room. The room counts as read
 * whether or not the sink recorded it, because its history is in the run's
 * context: a parent's private chat with the agent stops an email to a second
 * parent until a person looks.
 */

export type SubscriberEmailScope = {
  agentId: string
  organizationId: string
  teamId: string
  channelId: string
  sink: Pick<ConsumedSourceSink, 'list' | 'organizationWideReads'>
}

/** Whether every recipient can read the room: a team-public standard room, or one each of them is a member of. */
const recipientsReadRoom = async (
  prisma: PrismaClient,
  scope: Pick<SubscriberEmailScope, 'channelId' | 'organizationId' | 'teamId'>,
  userIds: readonly string[],
): Promise<boolean> => {
  const channel = await prisma.channel.findUnique({
    where: { id: scope.channelId },
    select: {
      archivedAt: true,
      dashboardId: true,
      deletedAt: true,
      organizationId: true,
      project: { select: { isSecurityProject: true, teamId: true, visibility: true } },
      systemChannelType: true,
      teamId: true,
      type: true,
      visibility: true,
    },
  })
  if (!channel || channel.deletedAt || channel.archivedAt) return false
  if (channel.organizationId !== undefined && channel.organizationId !== scope.organizationId) return false
  const owningTeamId = channel.project?.teamId ?? channel.teamId
  if (owningTeamId !== undefined && owningTeamId !== scope.teamId) return false
  const isTeamPublicRoom =
    channel.visibility === 'public'
    && channel.type !== 'dm'
    && !channel.systemChannelType
    && !channel.dashboardId
    && !channel.project?.isSecurityProject
    && (!channel.project || channel.project.visibility === 'public')
  if (isTeamPublicRoom) return true
  const people = [...new Set(userIds)]
  if (people.length === 0) return false
  const members = await prisma.channelMember.count({ where: { channelId: scope.channelId, userId: { in: people } } })
  return members === people.length
}

/** What this run read that some recipient may not; empty means the email may go without a Send. */
export const subscriberEmailRestrictions = async (
  prisma: PrismaClient, scope: SubscriberEmailScope, recipients: readonly Pick<SubscriberRecipient, 'userId'>[],
): Promise<BasisScope[]> => {
  const room: BasisScope = { scopeId: scope.channelId, scopeType: 'channel' }
  const roomReadable = await recipientsReadRoom(prisma, scope, recipients.map(({ userId }) => userId))
  const restrictions = subtractImpliedScopes([...scope.sink.list(), ...scope.sink.organizationWideReads()], [
    { scopeId: scope.agentId, scopeType: 'agent' },
    { scopeId: scope.teamId, scopeType: 'team' },
    { scopeId: scope.organizationId, scopeType: 'organization' },
    ...(roomReadable ? [room] : []),
  ])
  if (roomReadable) return restrictions
  return [room, ...restrictions.filter((entry) => entry.scopeType !== 'channel' || entry.scopeId !== room.scopeId)]
}

/** The agent's own shared mailbox in the run's team, on to send, with what the roster read needs. */
export const loadSubscriberMailbox = (prisma: PrismaClient, input: {
  agentId: string; organizationId: string; teamId: string
}) => prisma.agentMailbox.findFirst({
  select: { address: true, agentId: true, createdByUserId: true, id: true, inferenceOrigin: true,
    organizationId: true, principalUserId: true, teamId: true },
  where: { agentId: input.agentId, canSend: true, deletedAt: null, enabled: true, organizationId: input.organizationId,
    principalUserId: null, retiredAt: null, status: 'active', teamId: input.teamId },
})

export type SubscriberEmailPlan = {
  mailbox: NonNullable<Awaited<ReturnType<typeof loadSubscriberMailbox>>>
  recipients: SubscriberRecipient[]
  restrictions: BasisScope[]
}

/** Who the email would go to now and what stops it, or null when the agent has no mailbox to send from. */
export const planSubscriberEmail = async (
  prisma: PrismaClient, scope: SubscriberEmailScope, admission: HumanAuthorityAdmission | undefined,
): Promise<SubscriberEmailPlan | null> => {
  const mailbox = await loadSubscriberMailbox(prisma, scope)
  if (!mailbox) return null
  const recipients = await resolveSubscriberRecipients(prisma, mailbox, admission)
  const restrictions = recipients.length ? await subscriberEmailRestrictions(prisma, scope, recipients) : []
  return { mailbox, recipients, restrictions }
}

export const runSubscriberEmailScope = (context: RunContext): SubscriberEmailScope => ({
  agentId: context.agent.id,
  channelId: context.channel.id,
  organizationId: context.channel.organizationId,
  sink: context.consumedSources,
  teamId: context.channel.owningTeamId ?? context.channel.teamId,
})

/**
 * The `structuralGate` hook for `email_subscribers_send`: it owns the
 * decision, so the tool never falls through to a standing consent. It asks a
 * person only when the run read something a recipient may not; an agent with
 * no mailbox or nobody subscribed is let through to the tool, which says so.
 * The steward who approves is the agent's, as for its other email.
 */
export const buildSubscriberEmailApprovalHook = (
  prisma: PrismaClient,
  context: RunContext,
  admission: HumanAuthorityAdmission | undefined,
  reader: EmailApproverReader = {},
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== EMAIL_SUBSCRIBERS_SEND_TOOL_ID) return null
    const plan = await planSubscriberEmail(prisma, runSubscriberEmailScope(context), admission)
    if (!plan?.recipients.length || !plan.restrictions.length) return { escalate: false }
    return {
      contextExtra: {
        externalDisclosureSources: plan.restrictions.map((entry) => `${entry.scopeType}:${entry.scopeId}`),
        recipientCount: plan.recipients.length,
      },
      escalate: true,
      reason: 'It may include something one of the people it goes to cannot see, such as a private chat.',
      requiredApproverUserId: await resolveEmailApprover(prisma, {
        organizationId: context.channel.organizationId,
        userId: context.run.principalUserId ?? context.agent.ownerUserId,
      }, reader),
    }
  }
