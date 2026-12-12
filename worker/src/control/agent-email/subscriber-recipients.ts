import type { PrismaClient } from '@prisma/client'
import { normalizeOutboundAddress } from '@nessie/agent-mail'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { listAgentEmailSubscriptions } from '@nessie/team-admin'

import { walkMailboxTeamRoster, type RosterMailbox } from './team-roster.js'

/** One person an agent's subscriber email goes to, read live at send time. */
export type SubscriberRecipient = { subscriptionId: string; userId: string; email: string }

/**
 * The people who switched the agent's emails on and are, right now, active
 * members of its team with an address (docs/standards/agent-email-subscribers.md).
 * The address is the directory's own, read through the same live roster the
 * inbound sender screen reads; a switch left on by somebody who has since
 * left the team reaches nobody.
 */
export const resolveSubscriberRecipients = async (
  prisma: PrismaClient,
  mailbox: RosterMailbox & { agentId: string },
  admission: HumanAuthorityAdmission | undefined,
): Promise<SubscriberRecipient[]> => {
  const subscriptions = await listAgentEmailSubscriptions(prisma, { agentId: mailbox.agentId, teamId: mailbox.teamId })
  if (!subscriptions.length) return []
  const found = new Map<string, SubscriberRecipient>()
  await walkMailboxTeamRoster(prisma, mailbox, admission, (member) => {
    const email = normalizeOutboundAddress(member.email)
    if (!email) return false
    const subscription = subscriptions.find((candidate) => !found.has(candidate.id)
      && ((member.localUserId !== null && candidate.userId === member.localUserId)
        || (member.uoaSub !== null && candidate.user.uoaSub === member.uoaSub)))
    if (subscription) {
      found.set(subscription.id, { email, subscriptionId: subscription.id,
        userId: subscription.userId })
    }
    return found.size === subscriptions.length
  })
  return subscriptions.flatMap((subscription) => {
    const recipient = found.get(subscription.id)
    return recipient ? [recipient] : []
  })
}
