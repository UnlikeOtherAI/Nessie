import type { Prisma } from '@prisma/client'
import { SYSTEM_TOOL_DEFINITIONS, type BuiltinToolDefinition } from '@nessie/runtime'
import {
  CardPostToolOutputSchema,
  readCardPostInput,
  type AgentCardSpec,
  type CardPostToolInput,
  type MailComposeCardRecord,
  type PreparedCardActions,
  type PreparedCardActionSummary,
} from '@nessie/schemas'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { admitRunAttachmentRead } from '../first-party-attachments.js'
import { ToolArgumentsError } from '../tool-util.js'
import { postAgentCard } from './agent-card-post.js'
import { assertCardSecretDestinations } from './card-secrets.js'

/**
 * `card_post` — the one tool behind every agent chat card.
 *
 * The card row is the authority and the message carries only its id; the
 * message exists so the card sits in the thread, the unread counters, search,
 * notifications and the model's own transcript window like anything else said
 * in the conversation.
 *
 * Design: docs/plans/2026-09-01-agent-chat-cards.md
 */

/**
 * An image block names an attachment, never a URL, so a card can only show
 * something the run could already see. Reach is the `attachment_read` rule:
 * message-linked, same organisation, and inside a channel the reader can see —
 * with an autonomous run bounded by its own channel.
 */
const assertReachableImages = async (
  context: BuiltinToolRuntimeContext,
  spec: AgentCardSpec,
): Promise<void> => {
  const attachmentIds = spec.blocks.flatMap((block) =>
    block.type === 'image' ? [block.attachmentId] : [],
  )
  if (attachmentIds.length === 0) return

  for (const attachmentId of attachmentIds) {
    const attachment = await admitRunAttachmentRead(context.prisma, {
      organizationId: context.channel.organizationId,
      channelId: context.channel.id,
      owningTeamId: context.channel.owningTeamId ?? null,
      actorContext: context.actorContext,
      consumedSources: context.consumedSources,
    }, attachmentId)
    if (!attachment || !attachment.messageId) {
      throw new Error(`Attachment ${attachmentId} is not available to show on a card.`)
    }
    if (!attachment.mime.startsWith('image/')) {
      throw new Error(`Attachment ${attachmentId} is not an image.`)
    }
  }
}

/**
 * Who the agent asked. `requester` is the default when a person actually asked
 * for this run: an "Allow" pressed by a bystander on somebody else's behalf is
 * the failure worth avoiding. An unattended run has no requester, so it falls
 * back to the thread — whoever reads the channel answers.
 */
const resolveRespondentUserIds = async (
  context: BuiltinToolRuntimeContext,
  respondents: CardPostToolInput['respondents'],
): Promise<string[]> => {
  const requesterId = context.run.originatingUserId ?? context.run.principalUserId ?? null
  const choice = respondents ?? (requesterId ? 'requester' : 'thread')

  if (choice === 'thread') return []
  if (choice === 'requester') {
    if (!requesterId) {
      throw new Error(
        'This run has no requesting person, so respondents:"requester" has nobody to ask. '
        + 'Use "thread" or name userIds.',
      )
    }
    return [requesterId]
  }

  const requested = [...new Set(choice.userIds)]
  // Never ask somebody who cannot see the card: they would be named as the
  // blocker on a card they can never open.
  const reachable = await context.prisma.channelMember.findMany({
    select: { userId: true },
    where: { channelId: context.channel.id, userId: { in: requested } },
  })
  const reachableIds = new Set(reachable.map((member) => member.userId))
  const unreachable = requested.filter((userId) => !reachableIds.has(userId))
  if (unreachable.length > 0) {
    throw new Error(
      `These people are not in this conversation and cannot answer a card here: ${unreachable.join(', ')}.`,
    )
  }
  return requested
}

/** A prepared call's arguments are stored on the row; a card is not a file store. */
const MAX_PREPARED_ARGUMENT_BYTES = 16_000

/**
 * A prepared call runs when its button is pressed, without the model reading
 * anything first, so it may only stand for a decision the press makes whole:
 * a plain button (not a doorway), on a card with nothing to fill in or choose
 * (entered values and chosen answers could never reach the prepared
 * arguments), posted by a run that finishes its turn rather than waiting on
 * the answer (a waiting run is resumed to carry on its own work). Refused
 * here, where the agent can still fix it, rather than at the press.
 */
const assertPreparedActions = (input: CardPostToolInput): void => {
  const prepared = Object.entries(input.prepared ?? {})
  if (prepared.length === 0) return
  if (input.wait) throw new ToolArgumentsError('A card with prepared buttons cannot also wait: drop wait or prepared.')
  if (input.card.blocks.some((block) =>
    block.type === 'input' || block.type === 'choice' || block.type === 'secret')) {
    throw new ToolArgumentsError('Prepared buttons need a card with no input, choice or secret fields: '
      + 'what the person types or chooses could never reach the prepared arguments.')
  }
  for (const [key, call] of prepared) {
    const action = input.card.actions.find((candidate) => candidate.key === key)
    if (!action) throw new ToolArgumentsError(`prepared names "${key}", which is not one of this card's buttons.`)
    if (action.href) throw new ToolArgumentsError(`The "${action.label}" button opens a page, so it cannot also run a call.`)
    if (call.tool === 'card_post') throw new ToolArgumentsError('A prepared button cannot post another card.')
    if (Buffer.byteLength(JSON.stringify(call.arguments), 'utf8') > MAX_PREPARED_ARGUMENT_BYTES) {
      throw new ToolArgumentsError(`The "${action.label}" button's prepared arguments are too large.`)
    }
  }
}

const EXTERNAL_BUILTIN_CATEGORIES = new Set(['email-calendar', 'clients', 'social-media', 'browser'])
const EXTERNAL_TOOL_SUFFIX = /(?:_send|_post|_publish|_invite|_reply|_email|_sms|_call|_text|_webhook)$/i

const builtinEffectClass = (def: BuiltinToolDefinition): PreparedCardActionSummary['effectClass'] => {
  if (def.safe) return 'read'
  if (EXTERNAL_BUILTIN_CATEGORIES.has(def.category) || EXTERNAL_TOOL_SUFFIX.test(def.id)) return 'external'
  return 'write'
}

/**
 * Derive server-owned button disclosure metadata for model-authored `card_post`
 * prepared actions so viewers see what tool and effect class a press runs.
 */
const annotatePreparedActions = async (
  context: BuiltinToolRuntimeContext,
  prepared: NonNullable<CardPostToolInput['prepared']>,
): Promise<PreparedCardActions> => {
  const entries = await Promise.all(
    Object.entries(prepared).map(async ([key, call]) => {
      const builtin = SYSTEM_TOOL_DEFINITIONS.find((def) => def.id === call.tool)
      let summary: PreparedCardActionSummary
      if (builtin) {
        summary = { toolTitle: builtin.label, effectClass: builtinEffectClass(builtin) }
      } else {
        const reg = await context.prisma.toolRegistryEntry?.findFirst({
          where: { organizationId: context.channel.organizationId, toolId: call.tool },
          select: { label: true, safe: true },
        })
        summary = {
          toolTitle: reg?.label?.trim() || call.tool,
          effectClass: reg?.safe ? 'read' : 'external',
        }
      }
      return [key, { ...call, summary }] as const
    }),
  )
  return Object.fromEntries(entries)
}

export const runCardPostTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  trusted?: { mailCompose: MailComposeCardRecord; authorizePost: (tx: Prisma.TransactionClient) => Promise<void> },
): Promise<ToolExecutionResult> => {
  const read = readCardPostInput(input)
  if (!read.ok) throw new ToolArgumentsError(`That card is not valid. ${read.reason}`)
  const args = read.data
  assertPreparedActions(args)
  const runContext = context.runContext
  if (!runContext) {
    throw new Error('Unable to resolve the current conversation.')
  }

  const previews = trusted ? undefined : runContext.cardPreviews
  const callId = context.toolCallId
  const preview = callId ? await previews?.claim(callId, context.signal) : undefined
  try {
    await assertReachableImages(context, args.card)
    // Validated at post time, not at press time: a card offering to store a
    // credential somewhere it cannot go should never be shown to anybody.
    const secretDestinations = await assertCardSecretDestinations(context, args.card)

    const respondentUserIds = await resolveRespondentUserIds(context, args.respondents)
    const expiresAt = args.expiresIn
      ? new Date(Date.now() + args.expiresIn * 1000)
      : null

    context.signal?.throwIfAborted()
    await preview?.display(args.card)
    context.signal?.throwIfAborted()
    const preparedActions = args.prepared && Object.keys(args.prepared).length > 0
      ? await annotatePreparedActions(context, args.prepared)
      : undefined
    const created = await postAgentCard(context, runContext, {
      ...(preview ? { previewCardId: preview.cardId } : {}),
      card: args.card,
      wait: args.wait,
      expiresAt,
      ...(preparedActions ? { preparedActions } : {}),
      respondentUserIds,
      ...(trusted ? { mailCompose: trusted.mailCompose, authorizePost: trusted.authorizePost } : {}),
    })

    const output = CardPostToolOutputSchema.parse({
      cardId: created.cardId,
      messageId: created.messageId,
      status: 'open' as const,
    })

    return {
      // The card is this turn's message in the conversation, so the run owes the
      // person nothing further and may end without a word.
      deliveredToConversation: true,
      inputSummary:
        `title=${args.card.title}; actions=${args.card.actions.length}`
        + `; respondents=${respondentUserIds.length === 0 ? 'thread' : respondentUserIds.length}`
        + `${args.wait ? '; wait' : ''}`
        + `${args.prepared ? `; prepared=${Object.keys(args.prepared).length}` : ''}`
        + `${secretDestinations.length > 0 ? `; secrets=${secretDestinations.length}` : ''}`,
      outputPreview: JSON.stringify(output),
      ...(args.wait ? { pendingInput: { cardId: created.cardId } } : {}),
      toolName: 'card_post',
    }
  } finally {
    await preview?.close()
  }
}
