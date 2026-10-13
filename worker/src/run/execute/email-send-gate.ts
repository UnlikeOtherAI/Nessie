import { FrozenHostedEmailArgsSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { EMAIL_SEND_TOOL_ID } from '@nessie/runtime'

import { liveApproverOrNull } from './approver.js'
import {
  emailConversationScope,
  sourcesBeyondOutsideRecipient,
  type BasisScope,
} from './disclosure-basis.js'
import type { RunContext } from './types.js'

/**
 * Whether a proposed `email_send` needs a human before it leaves the building.
 *
 * The requirement is **structural**, stated here rather than in `PolicyRule`
 * rows, because `evaluateToolInvokePolicy` defaults to *allow* when no rule
 * matches and default seeding writes no rule for sending mail — a policy-only
 * gate would therefore be absent in every organisation that never configured
 * one, which is the fail-open this whole feature cannot afford.
 *
 * Every send needs explicit human approval. More specific reasons remain
 * visible when legacy mailbox policies encounter these boundaries:
 *
 *  1. the mailbox's own `sendPolicy` says so (the default);
 *  2. an unattended run is opening a *new* conversation — nobody asked for it
 *     and nobody is watching;
 *  3. the mailbox has already sent its hourly allowance, so the overflow parks
 *     for a person instead of being dropped or blasted out;
 *  4. the run consumed a privileged source beyond the conversation it is
 *     replying in, the room it runs in and the agent itself — another
 *     correspondent's mail included — so somebody must decide whether that
 *     material may leave the organisation.
 *
 * (4) is the one that cannot be expressed as a policy at all: it is a property
 * of what this particular run happened to read. It is measured against the
 * recipient, never against the room: the room's organisation, project and team
 * imply nothing for somebody outside Nessie, so a team knowledge space or a
 * team connector read in the mailbox's own team still asks.
 */

export type EmailSendGateDecision = {
  required: boolean
  reason:
    | 'policy_approval'
    | 'unattended_new_conversation'
    | 'rate_limited'
    | 'external_disclosure'
    | null
  /** Privileged scopes beyond the answered conversation, the room and the agent, named for the approver. */
  externalSources: BasisScope[]
}

/**
 * Why the person is being asked, in their words. Rendered on the approval card
 * beside the draft, because "approval required" alone does not tell somebody
 * whether to read the message carefully or just press send. Deliberately names
 * no address: the card's row is readable by an org owner.
 */
const gateReason = (decision: EmailSendGateDecision): string => {
  switch (decision.reason) {
    case 'policy_approval':
      return 'This mailbox asks you to approve every message before it leaves.'
    case 'unattended_new_conversation':
      return 'Nobody asked for this — the agent is starting a new conversation on its own.'
    case 'rate_limited':
      return 'This mailbox has already sent its hourly allowance.'
    case 'external_disclosure':
      return (
        'This reply was built from material the recipient cannot reach: '
        + decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`).join(', ')
      )
    default:
      return 'This message needs your approval before it leaves.'
  }
}

export const evaluateEmailSendGate = async (
  prisma: PrismaClient,
  context: RunContext,
  input: {
    args: Record<string, unknown>
    interactive: boolean
  },
): Promise<EmailSendGateDecision> => {
  const mailbox = await prisma.agentMailbox.findFirst({
    select: { id: true, sendPolicy: true },
    where: {
      agentId: context.agent.id,
      teamId: context.channel.owningTeamId ?? context.channel.teamId,
      OR: [{ principalUserId: null }, {
        principalUserId: context.run.principalUserId ?? context.soleReaderUserId ?? null,
      }],
      organizationId: context.channel.organizationId,
      enabled: true,
      canSend: true,
      deletedAt: null,
      retiredAt: null,
      status: 'active',
    },
  })
  // No mailbox: the tool itself will refuse. Nothing to gate.
  if (!mailbox) return { externalSources: [], reason: null, required: false }

  // The authorizer rejects reserved model fields before constructing this private binding.
  const frozen = FrozenHostedEmailArgsSchema.safeParse(input.args)
  const startsNewConversation = frozen.success ? frozen.data.frozenEmailSend.conversationId === null
    : Array.isArray(input.args.to) && (input.args.to as unknown[]).length > 0
  // A reply goes to the correspondents of the conversation this run is
  // answering, so that conversation is already theirs. Nothing else in the
  // mailbox is: not another correspondent's conversation, not the listing that
  // names them all — and a new conversation goes to people party to none of it.
  const answeredConversationId = startsNewConversation
    ? null
    : context.emailConversationId ?? null

  // What the run read that the recipient has no claim to. Computed first
  // because it is reported even when another reason triggers the gate — the
  // approver should see it either way.
  const externalSources = sourcesBeyondOutsideRecipient(context.consumedSources, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    correspondence: answeredConversationId ? emailConversationScope(answeredConversationId) : null,
  })

  if (mailbox.sendPolicy === 'approval') {
    return { externalSources, reason: 'policy_approval', required: true }
  }

  // Legacy auto_reply/auto policies cannot authorize sending. Preserve the
  // useful reason when an unattended run proposes new correspondence.
  if (!input.interactive && startsNewConversation) {
    return { externalSources, reason: 'unattended_new_conversation', required: true }
  }

  if (externalSources.length > 0) {
    return { externalSources, reason: 'external_disclosure', required: true }
  }

  const sentInLastHour = await prisma.emailMessage.count({
    where: {
      createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
      direction: 'outbound',
      mailboxId: mailbox.id,
    },
  })
  const limit = emailSendRateLimit()
  if (sentInLastHour >= limit) {
    return { externalSources, reason: 'rate_limited', required: true }
  }

  return { externalSources, reason: 'policy_approval', required: true }
}

const emailSendRateLimit = (): number => {
  const configured = Number(process.env.NESSIE_AGENT_MAIL_MAX_SENDS_PER_HOUR)
  return Number.isFinite(configured) && configured > 0 ? configured : 30
}

/**
 * The `structuralGate` hook the agentic loop hands to tool authorization.
 *
 * Returning non-null makes this family authoritative for that tool, so
 * `email_send` never falls through to the send-as-you standing-consent path:
 * nobody's account is being borrowed by an agent mailbox, and its reasons to
 * stop are its own. Every other tool returns null and pays one comparison.
 */
export const buildEmailSendApprovalHook = (
  prisma: PrismaClient,
  context: RunContext,
  interactive: boolean,
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== EMAIL_SEND_TOOL_ID) return null
    const decision = await evaluateEmailSendGate(prisma, context, {
      args: input.args,
      interactive,
    })
    // Owned but not gated: `{escalate:false}` still claims the decision, which
    // is what keeps this tool off the standing-consent path.
    if (!decision.required) return { escalate: false }
    return {
      escalate: true,
      reason: gateReason(decision),
      // Address-free by rule: this row is readable through the approvals
      // surface by an org owner, while the draft itself — recipients included
      // — is resolved at read time by the owner-gated draft route. Only the
      // scopes that forced the ask are recorded here, and a scope id names an
      // audience, not a person's mail.
      contextExtra: {
        emailConversationId: context.emailConversationId ?? null,
        externalDisclosureSources: decision.externalSources.map(
          (scope) => `${scope.scopeType}:${scope.scopeId}`,
        ),
      },
      // The mailbox belongs to the agent, and the agent belongs to its steward:
      // a send acting as their agent is theirs to authorize. Falls back to the
      // owner role when the agent is unowned or its steward is deactivated.
      requiredApproverUserId: await liveApproverOrNull(prisma, {
        organizationId: context.channel.organizationId,
        userId: context.run.principalUserId ?? context.agent.ownerUserId,
      }),
    }
  }
