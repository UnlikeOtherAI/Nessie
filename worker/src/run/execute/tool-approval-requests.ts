import { CLIENTS_REPLY_TOOL_ID, CLIENTS_TEXT_TOOL_ID, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'
import { Prisma, type PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, FrozenTicketCommentPublicationSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  APPROVAL_EXPIRY_EXTERNAL_ACCOUNT_MS,
  APPROVAL_EXPIRY_SUSPENDED_RUN_MS,
  createApprovalRequestOnce,
} from '@nessie/team-admin'

import { hashJsonValue, summarizeToolInput } from '../tool-util.js'
import { createAgentMessage } from './agent-message.js'
import { describeGoogleFileWrite } from './google-file-approval.js'
import type { RunContext } from './types.js'

// Thirty minutes when the run is simply parked; a day when the tool acts as
// the person on an external account, because the only person who may answer
// is the account's owner and they may not be watching right now. Both values
// are the shared ladder's, named there.
const approvalExpiryFor = (toolName: string): number =>
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(toolName)
    ? APPROVAL_EXPIRY_EXTERNAL_ACCOUNT_MS
    : APPROVAL_EXPIRY_SUSPENDED_RUN_MS

const mailboxSendAudience = (args: Record<string, unknown>): string => {
  const recipientCount = ['to', 'cc', 'bcc'].reduce(
    (count, key) => count + (Array.isArray(args[key]) ? args[key].length : 0),
    0,
  )
  return recipientCount === 1
    ? '1 recipient will receive it'
    : `${recipientCount} recipients will receive it`
}

/** The Microsoft 365 writes; each card shows the exact arguments the approval runs. */
const MICROSOFT_GATED_ACTIONS: Readonly<Record<string, { headline: string; audience: string }>> = {
  outlook_calendar_event_create: { headline: 'Create an Outlook event', audience: 'Nobody outside is contacted' },
  teams_chat_message_send: { headline: 'Send a Teams chat message as you', audience: 'The people in the chat will see it' },
  teams_channel_message_send: { headline: 'Post in a Teams channel as you', audience: 'Members of the channel will see it' },
  excel_rows_append: { headline: 'Add rows to an Excel workbook', audience: 'Anyone with the workbook will see them' },
  excel_range_update: { headline: 'Change cells in an Excel workbook', audience: 'Anyone with the workbook will see them' },
}

/** Enough of the exact arguments for the person to approve what will run, not a 200-character glimpse. */
const MICROSOFT_APPROVAL_SUMMARY_CHARS = 2_000

const describeGatedAction = (
  toolName: string,
  args: Record<string, unknown>,
): { headline: string; audience: string; inputSummary?: string; contentPreview?: true } => {
  const guests = Array.isArray(args.attendees) ? args.attendees.length : 0
  const guestLine = guests > 0
    ? `${guests} ${guests === 1 ? 'guest' : 'guests'} will be emailed`
    : 'Nobody outside is contacted'
  const title = typeof args.title === 'string' ? args.title : null
  const googleFile = describeGoogleFileWrite(toolName, args)
  if (googleFile) return googleFile

  if (toolName === 'calendar_event_create') {
    return { headline: title ? `Create “${title}”` : 'Create a calendar event', audience: guestLine }
  }
  if (toolName === 'calendar_event_update') {
    return {
      headline: title ? `Change “${title}”` : 'Change a calendar event',
      audience: guests > 0 ? guestLine : 'Guests on the event will be told',
    }
  }
  if (toolName === 'calendar_event_cancel') {
    return { headline: 'Cancel a calendar event', audience: 'Guests on the event will be told it is cancelled' }
  }
  if (toolName === 'gmail_draft_send') {
    return { headline: 'Send an email as you', audience: 'The recipients will receive it' }
  }
  const microsoft = MICROSOFT_GATED_ACTIONS[toolName]
  if (microsoft) {
    return toolName === 'outlook_calendar_event_create'
      ? { headline: title ? `Create “${title}” in Outlook` : microsoft.headline, audience: guests > 0 ? guestLine : microsoft.audience }
      : microsoft
  }
  if (toolName === 'mailbox_send') {
    return { audience: mailboxSendAudience(args), headline: 'Send an email from a connected mailbox' }
  }
  return { headline: `Run ${toolName}`, audience: 'This acts on your account' }
}

const allowedRuleReceipt = (toolName: string): { headline: string; audience: string } => {
  if (toolName === 'gmail_draft_send') return { headline: 'Sent an email as you', audience: 'Mail sent' }
  if (toolName === 'mailbox_send') return { headline: 'Sent an email from a connected mailbox', audience: 'Mail sent' }
  return { headline: `Ran ${toolName}`, audience: 'Completed under your standing rule' }
}

/** Post a basis-stamped, content-free standing-rule receipt. */
export const postAllowedByRuleCard = async (
  prisma: PrismaClient,
  context: RunContext,
  actorContext: AuthorizedActionContext,
  input: { toolName: string },
): Promise<void> => {
  const actingUserId = actorContext.actionContext.effectiveUserId
  if (!actingUserId) return
  const described = allowedRuleReceipt(input.toolName)
  try {
    context.consumedSources?.add({ scopeType: 'user', scopeId: actingUserId })
    await createAgentMessage(prisma, context, {
      agentId: context.agent.id,
      content: described.headline,
      metadata: {
        card: { kind: 'allowed_by_rule', audience: described.audience, headline: described.headline },
      },
      role: 'assistant',
      threadId: context.run.threadId,
    })
  } catch (error) {
    console.error('[worker.allowed-by-rule] could not post receipt', error)
  }
}

export type CreateToolApprovalRequestInput = {
  actorContext: AuthorizedActionContext
  approvalActionType?: string
  args: Record<string, unknown>
  context: RunContext
  contextExtra?: Record<string, unknown>
  interactive: boolean
  messageId: string
  policyRuleId?: string
  reason?: string
  requiredApproverUserId?: string | null
  toolCallId: string
  toolName: string
  boundaryReason?: string
  /** Checkpoint and parked state commit with the frozen approval before alerts. */
  prepare?: (tx: Prisma.TransactionClient) => Promise<void>
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

/**
 * A Clients reply's card names the channel and says it is a reply to a
 * customer — never the customer's name or the draft's text, which a viewer who
 * may read the conversation resolves at read time from the frozen invocation.
 */
export const clientsReplyCardContext = (input: CreateToolApprovalRequestInput) => {
  const extra = input.contextExtra ?? {}
  const channel = typeof extra.clientsChannel === 'string' ? extra.clientsChannel : 'a Clients channel'
  return {
    audience: 'The customer will receive it',
    boundaryReason: input.boundaryReason ?? null,
    externalDisclosureSources: stringList(extra.externalDisclosureSources),
    headline: `Send a reply to a customer on ${channel}`,
    toolName: input.toolName,
    ...(typeof extra.commsConversationId === 'string' ? { commsConversationId: extra.commsConversationId } : {}),
    ...(typeof extra.commsEndpointId === 'string' ? { commsEndpointId: extra.commsEndpointId } : {}),
  }
}

/** Persists a one-time approval and the exact frozen invocation it resumes. */
export const createToolApprovalRequest = async (
  prisma: PrismaClient,
  input: CreateToolApprovalRequestInput,
): Promise<{ id: string }> => {
  const publication = input.toolName === 'ticket_comment_add'
    ? FrozenTicketCommentPublicationSchema.safeParse(input.args) : null
  const exactPublication = publication?.success === true
  if (exactPublication && (publication.data.ownerUserId !== input.requiredApproverUserId
    || publication.data.agentId !== input.context.agent.id || publication.data.runId !== input.context.run.id)) {
    throw new Error('This ticket publication has no exact accountable approver.')
  }
  const approvalContext = exactPublication
    ? { publicationPreview: true, toolName: input.toolName,
        headline: 'Post a comment to this ticket',
        audience: 'People who can read this ticket in Nessie or Linear will see the comment and screenshots.' }
    : input.toolName === 'email_send'
      ? { headline: 'Review an email before sending', audience: 'The recipients will receive it',
          externalDisclosureSources: stringList(input.contextExtra?.externalDisclosureSources),
          ...(typeof input.contextExtra?.emailConversationId === 'string'
            ? { emailConversationId: input.contextExtra.emailConversationId } : {}) }
    : input.toolName === 'mailbox_send'
    ? {
        audience: mailboxSendAudience(input.args),
        externalDisclosureSources: Array.isArray(input.contextExtra?.externalDisclosureSources)
          ? input.contextExtra.externalDisclosureSources.filter(
              (source): source is string => typeof source === 'string',
            )
          : [],
        headline: 'Send an email from a connected mailbox',
        ...(typeof input.contextExtra?.mailboxConnectionId === 'string'
          ? { mailboxConnectionId: input.contextExtra.mailboxConnectionId }
          : {}),
      }
    : input.toolName === 'gmail_draft_send'
      ? {
          audience: 'The recipients will receive it',
          externalDisclosureSources: Array.isArray(input.contextExtra?.externalDisclosureSources)
            ? input.contextExtra.externalDisclosureSources.filter(
                (source): source is string => typeof source === 'string',
              )
            : [],
          headline: 'Send an email as you',
          // The exact words, addresses and blind copies are intentionally
          // absent here. Approval rows are otherwise visible to organization
          // owners; the pinned preview endpoint reads the frozen resume args.
        }
      : input.toolName === CLIENTS_REPLY_TOOL_ID
        ? clientsReplyCardContext(input)
      : input.toolName === CLIENTS_TEXT_TOOL_ID
        ? { ...clientsReplyCardContext(input), headline: `Text a customer first on ${
          typeof input.contextExtra?.clientsChannel === 'string' ? input.contextExtra.clientsChannel : 'an SMS channel'}` }
        : {
          approvalActionType: input.approvalActionType ?? null,
          boundaryReason: input.boundaryReason ?? null,
          inputSummary: summarizeToolInput(input.args,
            MICROSOFT_GATED_ACTIONS[input.toolName] ? MICROSOFT_APPROVAL_SUMMARY_CHARS : undefined),
          policyRuleId: input.policyRuleId ?? null,
          toolName: input.toolName,
          ...describeGatedAction(input.toolName, input.args),
          ...(input.contextExtra ?? {}),
        }

  // Fail closed, for connected mailboxes specifically. A `mailbox_send` is
  // pinned to the mailbox's accountable owner; persisting it with a null
  // approver instead lets anybody who can see the channel approve mail sent
  // from somebody else's mailbox. `evaluateMailboxSendGate` already refuses
  // when it can find no live owner, so reaching here with no approver means the
  // gate did not resolve the mailbox at all — deny rather than widen.
  //
  // Deliberately not every structurally gated tool: that set spans the browser
  // and calendar families, where an unpinned approval is the normal shape.
  if (input.toolName === 'mailbox_send'
    && !(input.requiredApproverUserId ?? input.actorContext.actionContext.effectiveUserId)) {
    throw new Error(
      'This send has no accountable approver. Reconnect the mailbox before sending.',
    )
  }

  try {
    // The shared creator takes the advisory lock, dedupes on the tool call
    // and counts the requester's pending pile inside that lock — the three
    // things this door used to do without one another's company (a bare
    // create plus a P2002 catch). The lock keys on the requester alone so
    // the ceiling is counted against the agent's whole pile, not one tool
    // call's slice of it.
    const { approval } = await createApprovalRequestOnce(prisma, {
      action: APPROVAL_ACTIONS.toolInvoke,
      actorContext: input.actorContext,
      argsHash: hashJsonValue(input.args),
      channelId: input.context.channel.id,
      context: approvalContext,
      expiresInMs: approvalExpiryFor(input.toolName),
      lockKey: `tool-invoke:${input.context.channel.organizationId}:${input.context.agent.id}`,
      matches: (pending) => pending.toolCallId === input.toolCallId,
      projectId: input.context.channel.projectId,
      teamId: input.context.channel.teamId,
      reason: input.toolName === 'mailbox_send'
        ? 'Approval is required before sending from a connected mailbox.'
        : input.toolName === CLIENTS_REPLY_TOOL_ID
          ? 'Approval is required before replying to a customer.'
          : input.reason ?? `Tool ${input.toolName} requires approval before it can run.`,
      requiredApproverUserId:
        exactPublication || STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(input.toolName)
          ? input.requiredApproverUserId
            ?? input.actorContext.actionContext.effectiveUserId
            ?? null
          : null,
      requester: { agentId: input.context.agent.id },
      ...(input.prepare ? { prepare: input.prepare } : {}),
      resumeState: {
        actorContext: input.actorContext,
        args: input.args,
        interactive: input.interactive,
        messageId: input.messageId,
      } as Prisma.InputJsonValue,
      runId: input.context.run.id,
      taskId: input.context.task.id,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
    })
    return { id: approval.id }
  } catch (error) {
    // The one duplicate the creator cannot hand back is an already-*resolved*
    // row: its match set is pending-only, while the unique index on
    // (runId, toolCallId) spans every status. A redelivered run whose
    // approval was already answered lands here — return that row, exactly as
    // the pre-shared implementation did.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      throw error
    }
    const raced = await prisma.approvalRequest.findFirst({
      where: { runId: input.context.run.id, toolCallId: input.toolCallId },
      select: { id: true },
    })
    if (!raced) throw error
    return raced
  }
}
