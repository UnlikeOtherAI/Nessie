import type { PrismaClient } from '@prisma/client'
import { MAILBOX_SEND_TOOL_ID } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listReachableMailboxes, signOutgoingMail, type ReachableMailbox } from '@nessie/team-admin'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-media'
import { agentEmailMedia, emailMediaRefusal, runEmailMediaContext } from '../pa-tools/email-body-media.js'
import { buildToolActorContext } from './policy.js'

import { liveApproverOrNull } from './approver.js'
import { sourcesBeyondOutsideRecipient } from './disclosure-basis.js'
import type { RunContext } from './types.js'

/**
 * Whether a proposed `mailbox_send` needs a person before it leaves.
 *
 * It always does, and that is a decision rather than an omission. A connected
 * mailbox is somebody's real address — a person's own, or a team's shared
 * `support@` — and the credential behind it is a password that reads and sends
 * everything. Every agent email send, including Gmail, needs the person's
 * exact Send decision; persisted standing grants apply only to Calendar.
 */

export type MailboxSendGateDecision = {
  externalDisclosureSources: string[]
  mailboxConnectionId: string
  requiredApproverUserId: string
  reason: string
}

const describe = (mailbox: ReachableMailbox, externalSources: string[]): string => {
  const who =
    mailbox.scope === 'user'
      ? `This would go out as ${mailbox.connection.address}, a personal mailbox.`
      : `This would go out as ${mailbox.connection.address}, a shared team mailbox.`
  if (externalSources.length === 0) return who
  return (
    `${who} It was also built from material the recipient cannot reach: `
    + `${externalSources.join(', ')}.`
  )
}

export const evaluateMailboxSendGate = async (
  prisma: PrismaClient,
  context: RunContext,
  input: { connectionId: string | null; effectiveUserId: string | null },
): Promise<MailboxSendGateDecision | null> => {
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  const reachable = await listReachableMailboxes(prisma, {
    agentId: context.agent.id,
    effectiveUserId: input.effectiveUserId,
    organizationId: context.channel.organizationId,
    ...(teamId ? { teamId } : {}),
  })
  // Resolve exactly as the tool will. If the call cannot name one mailbox the
  // tool refuses in words, and asking somebody to approve a send that cannot
  // happen would be worse than useless.
  const mailbox = input.connectionId
    ? reachable.find((entry) => entry.connection.id === input.connectionId)
    : reachable.length === 1
      ? reachable[0]
      : undefined
  if (!mailbox) return null

  // What the run read that the recipient has no claim to. The mailbox's own
  // scope is implied — answering the correspondence you were reading is the
  // ordinary case and must not be reported as a disclosure.
  const externalSources = sourcesBeyondOutsideRecipient(context.consumedSources, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    correspondence: mailbox.basis,
  }).map((scope) => `${scope.scopeType}:${scope.scopeId}`)

  const requiredApproverUserId = await liveApproverOrNull(prisma, {
    organizationId: context.channel.organizationId,
    userId: mailbox.connection.ownerUserId ?? mailbox.connection.createdByUserId,
  })
  if (!requiredApproverUserId) {
    throw new Error(
      'This mailbox has no active accountable owner. Reconnect it before sending.',
    )
  }

  return {
    externalDisclosureSources: externalSources,
    mailboxConnectionId: mailbox.connection.id,
    reason: describe(mailbox, externalSources),
    requiredApproverUserId,
  }
}

/**
 * The `structuralGate` contribution for connected mailboxes. Returning non-null
 * claims the decision, which keeps `mailbox_send` off the send-as-you standing
 * consent path — nobody's Google account is being borrowed here.
 */
const unresolvedMailboxMessage = (
  reachable: readonly ReachableMailbox[],
  connectionId: string | null,
): string => {
  if (reachable.length === 0) {
    return 'No connected mailbox is available for this agent.'
  }
  if (connectionId) {
    return `That mailbox connection is not available for this agent. Available mailboxes: ${
      reachable.map((entry) => `${entry.connection.address} (${entry.connection.id})`).join(', ')
    }.`
  }
  return `Multiple connected mailboxes are available. Choose one by passing accountId: ${
    reachable.map((entry) => `${entry.connection.address} (${entry.connection.id})`).join(', ')
  }.`
}

export const buildMailboxSendApprovalHook = (
  prisma: PrismaClient,
  context: RunContext,
  effectiveUserId: string | null,
  actorContext: AuthorizedActionContext,
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== MAILBOX_SEND_TOOL_ID) return null
    const rawConnectionId =
      typeof input.args.connectionId === 'string' ? input.args.connectionId : null
    const rawAccountId =
      typeof input.args.accountId === 'string' ? input.args.accountId : null
    if (rawConnectionId && rawAccountId && rawConnectionId !== rawAccountId) {
      throw new Error('Choose one matching accountId / connectionId.')
    }
    const connectionId = rawConnectionId ?? rawAccountId
    const decision = await evaluateMailboxSendGate(prisma, context, {
      connectionId,
      effectiveUserId,
    })
    if (!decision) {
      const teamId = context.channel.owningTeamId ?? context.channel.teamId
      const reachable = await listReachableMailboxes(prisma, {
        agentId: context.agent.id,
        effectiveUserId,
        organizationId: context.channel.organizationId,
        ...(teamId ? { teamId } : {}),
      })
      return {
        escalate: false as const,
        denyMessage: unresolvedMailboxMessage(reachable, connectionId),
      }
    }
    let signedMail
    if (typeof input.args.text === 'string' && hasEmailBodyMedia(input.args.text)) {
      const mailbox = await prisma.mailboxConnection.findFirstOrThrow({ where: {
        id: decision.mailboxConnectionId, organizationId: context.channel.organizationId,
      }, select: { address: true, teamId: true } })
      const media = agentEmailMedia(runEmailMediaContext(prisma, context,
        buildToolActorContext(actorContext, context, MAILBOX_SEND_TOOL_ID)), 'send')
      await media.prepare(input.args.text)
      signedMail = await signOutgoingMail(prisma, {
        organizationId: context.channel.organizationId, teamId: mailbox.teamId,
        kind: 'mailbox', mailboxId: decision.mailboxConnectionId, address: mailbox.address,
        author: { kind: 'agent', agentId: context.agent.id }, body: input.args.text,
        mediaAuthority: media.mediaAuthority, documentLinks: media.documentLinks,
      }).catch((error: unknown) => emailMediaRefusal(error, 'send'))
    }
    return {
      escalate: true as const,
      reason: decision.reason,
      requiredApproverUserId: decision.requiredApproverUserId,
      contextExtra: {
        externalDisclosureSources: decision.externalDisclosureSources,
        mailboxConnectionId: decision.mailboxConnectionId,
        ...(signedMail ? { signedMail } : {}),
      },
    }
  }
