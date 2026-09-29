import type { PrismaClient } from '@prisma/client'
import { layoutPrompt, type PromptLayout, type PromptSegment } from '@deep/agent'
import type { FileService, ProviderImage, ProviderMessage } from '@nessie/runtime'
import {
  partitionByDisclosure,
  resolveRoomSharedMessages,
  WITHHELD_MESSAGE_PLACEHOLDER,
  type DisclosureViewer,
} from '@nessie/runtime'
import {
  buildSpeakingStyleBlock,
} from '@nessie/schemas'
import type { BasisScope, ConsumedSourceSink } from './disclosure-basis.js'
import {
  describeAttachments,
  loadInlineImages,
  loadMessageAttachments,
} from '../message-attachments.js'
import { loadMessageCardNotes } from '../message-cards.js'
import {
  buildResearchRoutingBlock,
  type ResearchRoutingFacts,
} from './research-routing.js'
import {
  buildMailboxRoutingBlock,
  type MailboxRoutingFacts,
} from './mailbox-routing.js'
import { AGENT_BEHAVIOR_INSTRUCTIONS } from './agent-behavior-prompt.js'
import { conversationWindowSize } from './conversation-window.js'
import { buildAgentCardsBlock } from './agent-cards-prompt.js'
import {
  buildHandoffRoutingBlock,
  type HandoffRoutingFacts,
} from './handoff-routing.js'
import {
  buildConversationRoutingBlock,
  type ConversationRoutingFacts,
} from './conversation-routing.js'
import {
  buildAgentDocumentsBlock,
  type AgentDocumentsPromptFacts,
} from './agent-documents.js'
import { buildAgentTodoFactsBlock } from './agent-todo-facts.js'
import { buildExecutorReachBlock, type ExecutorReachFacts } from './executor-reach-facts.js'
import type { AgentTodoPromptFacts } from '@nessie/team-admin'
import { conversationTurnLineage } from './private-conversation-lineage.js'
import type { RunContext, StoredConversationMessage } from './types.js'
import {
  coverProviderInputComponent,
} from './provenanced-provider-input.js'
import { redactMessageContent } from '../message-redaction.js'
import { ticketWorkConversationWhere } from './ticket-work-setup.js'
import { replyDeliveryInstruction } from './reply-delivery.js'
import { buildSpecialistRoutingBlock, type SpecialistRoutingFacts } from './specialist-routing.js'
import { buildDeepCrmRoutingBlock, type DeepCrmRoutingFacts } from './deepcrm-routing.js'
import { buildOutcomeJobPromptBlock, type OutcomeJobPromptFacts } from './outcome-job-prompt.js'

export { AGENT_SECRET_SAFETY_INSTRUCTION } from '@nessie/schemas'

const coreInstructionBlock = (context: RunContext): string => {
  const coreDocuments = context.coreDocuments ?? []
  if (coreDocuments.length === 0) {
    const systemPrompt = context.agent.systemPrompt?.trim() ?? ''
    const speakingStyle = buildSpeakingStyleBlock(context.agent.speakingStyle) ?? ''
    return [
      systemPrompt ? `AGENTS.md:\n${systemPrompt}` : '',
      speakingStyle ? `personality.md:\n${speakingStyle}` : '',
    ].filter(Boolean).join('\n\n')
  }
  const documentInstructions = coreDocuments.map((document) => {
    const filename = document.role === 'identity' ? 'AGENTS.md' : 'personality.md'
    return `${filename}:\n${document.markdown}`
  })
  return [
    // A delegated child keeps its immutable server-authored assignment beside
    // the exact parent core snapshot inherited at spawn. Ordinary migrated
    // agents have null legacy columns, while code-owned built-ins use this
    // same fallback as their read-only AGENTS.md projection.
    context.agent.parentAgentId ? context.agent.systemPrompt?.trim() ?? '' : '',
    ...documentInstructions,
  ].filter(Boolean).join('\n\n')
}

// A turn's text as the model sees it: what was written, plus the inventory of
// any files that came with it. The note is what makes an image-only message a
// message at all, and what tells the model which attachments it can reach with
// `attachment_read` when it cannot look at them directly.
const withMessageNotes = (message: StoredConversationMessage): string => {
  const notes = [message.attachmentNote, message.cardNote].filter(
    (note): note is string => Boolean(note),
  )
  if (notes.length === 0) {
    return message.content
  }
  return message.content.trim()
    ? `${message.content}\n${notes.join('\n')}`
    : notes.join('\n')
}

/**
 * Render a stored conversation turn as a provider message. Assistant turns
 * authored by a *different* agent than the one now acting are prefixed with the
 * author's name so the model can tell "someone else said this" from "I said
 * this" — the acting agent's own turns stay unprefixed. Human turns pass through
 * unchanged (they are already the distinct `user` role), carrying any inlined
 * images so a vision-capable model can look at what was posted.
 */
const toProviderConversationMessage = (
  message: StoredConversationMessage,
  actingAgentId: string,
): ProviderMessage => {
  const content = withMessageNotes(message)
  const isOtherAgent =
    message.role === 'assistant'
    && !!message.authorAgentId
    && message.authorAgentId !== actingAgentId

  if (message.role === 'user') {
    return coverProviderInputComponent({
      content,
      role: 'user',
      ...(message.images?.length ? { images: message.images } : {}),
    }, 'conversation')
  }

  if (!isOtherAgent) {
    return coverProviderInputComponent({ content, role: message.role }, 'conversation')
  }

  const authorName = message.authorAgentName?.trim() || 'Another agent'
  return coverProviderInputComponent({ content: `${authorName}: ${content}`, role: 'assistant' }, 'conversation')
}

/**
 * The prompt as the model sees it, laid out for a provider's cache
 * (docs/plans/2026-09-29-prepared-runs/prompt-layout.md → "The prefix"):
 * the anchor and the conversation are the cross-run prefix, everything that
 * is this run's alone comes after it, and the delivery fact and the request
 * close it. deep.agent's `layoutPrompt` places the breakpoints and derives the
 * key from those segments, so neither is computed twice.
 */
export const buildModelPromptLayout = (
  conversation: StoredConversationMessage[],
  context: RunContext,
  prompt: string,
  memoryContext: string | null,
  options: PromptOptions = {},
): PromptLayout => layoutPrompt(buildPromptSegments(conversation, context, prompt, memoryContext, options))

/** The laid-out messages alone, for a caller that carries no markers. */
export const buildModelPrompt = (
  conversation: StoredConversationMessage[],
  context: RunContext,
  prompt: string,
  memoryContext: string | null,
  options: PromptOptions = {},
): ProviderMessage[] => buildModelPromptLayout(conversation, context, prompt, memoryContext, options).messages

/**
 * The messages whose last block is a cache breakpoint, by identity: the
 * anchor and the end of the conversation. The layout's last breakpoint is the
 * final message, which every connector marks on its own as the transcript
 * grows, so it is not carried.
 */
export const promptCacheMarkers = (layout: PromptLayout): ProviderMessage[] =>
  layout.cacheBreakpoints
    .filter((index) => index !== layout.messages.length - 1)
    .map((index) => layout.messages[index]!)

type PromptOptions = {
    /**
     * Untrusted working notes from an earlier incomplete run in this thread,
     * already framed by `buildCheckpointInjection`.
     */
    checkpointNotes?: string | null
    /** Server-authored tool-gate fact for an approval continuation. */
    approvalInstruction?: string | null
    /**
     * The email conversation this run was woken by, already carrying its own
     * untrusted framing. Mail lives outside `Message`, so this is the only path
     * its content reaches the model.
     */
    emailConversation?: string | null
    /** Structural toolset facts driving the research routing block (§9). */
    routing?: ResearchRoutingFacts
    /** The DeepCRM tools the toolset assembled, or why it holds none (`deepcrm-routing.ts`). */
    deepCrm?: DeepCrmRoutingFacts | null
    /** Structural toolset facts driving the mailbox/calendar routing block. */
    mailbox?: MailboxRoutingFacts
    /** Structural toolset facts driving the global-agent handoff block (D8). */
    handoff?: HandoffRoutingFacts
    /** Structural toolset facts driving the agent-conversation block. */
    conversations?: ConversationRoutingFacts
    specialists?: SpecialistRoutingFacts
    outcomeJobs?: OutcomeJobPromptFacts
    /** Bounded, durable to-do facts, omitted unless execution tools resolve. */
    todoFacts?: AgentTodoPromptFacts | null
    /** Structural home-space and toolset facts driving the documents block. */
    documents?: AgentDocumentsPromptFacts
    /** True when `card_post` is in this run's resolved builtin toolset. */
    hasCardTool?: boolean
    /** True when the live account-metadata read is available to this run. */
    hasAccountConnectionsTool?: boolean
    /** PA schema discovery is present, so setup instructions can stay deferred. */
    hasIntegrationGuide?: boolean
    /** True when `browser_login_request` is in this run's resolved builtin toolset. */
    hasBrowserLoginRequestTool?: boolean
    /**
     * True when `agent_tool_access_set` is in this run's resolved toolset:
     * this run grants another agent the browser tools itself, so the
     * Browserbase block must not send an owner to the Access tab for it.
     * The Designer's catalogue said "you grant it" while this block, rendered
     * for every agent without the fact, said "an owner must" — and it quoted
     * the refusal.
     */
    canGrantBrowserTools?: boolean
    /** A global specialist whose toolset the deployment fixes; excludes the PA. */
    ownToolsetFixed?: boolean
    /**
     * What the model can reach on a person's machine this turn, from the
     * run's bindings and its conversation lease (`loadExecutorReachFacts`).
     */
    executorReach?: ExecutorReachFacts | null
    /**
     * What a one-on-one reply is told about Jev's plan for it
     * (`buildOneOnOnePlanBlock`). Decided per message, so it rides behind the
     * clock with the other volatile facts.
     */
    replyPlan?: string | null
    /** The exact active temporary browser handoff for this resumed run. */
    temporaryBrowserAccess?: {
      expiresAt: Date
      grantId: string
      origins: string[]
    } | null
    /** Clock for the volatile time message. Injectable so tests can prove the
     * stable anchor carries no time at all. */
    now?: Date
}

const buildPromptSegments = (
  conversation: StoredConversationMessage[],
  context: RunContext,
  prompt: string,
  memoryContext: string | null,
  options: PromptOptions,
): PromptSegment[] => {
  const systemParts = [
    `You are ${context.agent.name}.`,
    ...AGENT_BEHAVIOR_INSTRUCTIONS,
    coreInstructionBlock(context),
    options.hasIntegrationGuide
      ? 'Use tool_catalog to inspect available capabilities and load the exact operations needed. '
        + 'Explore relevant guides before concluding that an action is unavailable.'
      : '',
    options.routing ? buildResearchRoutingBlock(options.routing) ?? '' : '',
    buildDeepCrmRoutingBlock(options.deepCrm) ?? '',
    options.mailbox ? buildMailboxRoutingBlock(options.mailbox) ?? '' : '',
    options.handoff ? buildHandoffRoutingBlock(options.handoff) ?? '' : '',
    options.conversations ? buildConversationRoutingBlock(options.conversations) ?? '' : '',
    options.specialists ? buildSpecialistRoutingBlock(options.specialists) ?? '' : '',
    options.outcomeJobs ? buildOutcomeJobPromptBlock(options.outcomeJobs) : '',
    buildAgentTodoFactsBlock(options.todoFacts ?? null) ?? '',
    options.documents ? buildAgentDocumentsBlock(options.documents) ?? '' : '',
    buildAgentCardsBlock({
      canGrantBrowserTools: options.canGrantBrowserTools ?? false,
      hasAccountConnectionsTool: options.hasAccountConnectionsTool ?? false,
      hasBrowserLoginRequestTool: options.hasBrowserLoginRequestTool ?? false,
      hasCardTool: options.hasCardTool ?? false,
      ownToolsetFixed: options.ownToolsetFixed ?? false,
    }) ?? '',
    options.temporaryBrowserAccess
      ? [
        'Temporary private browser access is active for this exact run.',
        `Grant ID: ${options.temporaryBrowserAccess.grantId}`,
        `Approved origins: ${options.temporaryBrowserAccess.origins.join(', ')}`,
        `Expires at: ${options.temporaryBrowserAccess.expiresAt.toISOString()}`,
        'Continue the work with the active session: use browser_observe, then browser_act as needed. '
          + 'Do not call browser_login_request again for these approved origins. Request a new login only '
          + 'when the required site is outside this list or this grant has expired or been revoked.',
      ].join('\n')
      : '',
  ].filter((part) => part.length > 0)

  const anchor: ProviderMessage[] = [coverProviderInputComponent(
    { content: systemParts.join('\n\n'), role: 'system' },
    'prompt_system',
  )]

  // The conversation comes straight after the anchor, and everything that is
  // this run's alone comes after the conversation. A run then opens with the
  // bytes the run before it opened with, plus what was said since, and a
  // provider reads that much back from its prompt cache. With the run's own
  // context in front, as it was, the conversation never matched: recalled
  // memory differs with every request.
  const lastConversationMessage = conversation.at(-1)
  // Compared against the raw stored content, never the attachment-annotated
  // render: a message whose only payload is a photo has empty text, and its
  // turn is already in the window above — appending it again would duplicate
  // the turn and strip its images.
  const shouldAppendPrompt =
    prompt.trim().length > 0
    && (!lastConversationMessage
      || lastConversationMessage.role !== 'user'
      || lastConversationMessage.content.trim() !== prompt.trim())
  const turns = conversation.map((message) => toProviderConversationMessage(message, context.agent.id))
  // The request being answered is held back to close the prompt, behind the
  // facts that are about it.
  const currentTurn = !shouldAppendPrompt && lastConversationMessage?.role === 'user'
    ? turns.pop() : undefined

  // Block 6: the run's own — memory, checkpoint notes, the approval fact, the
  // email conversation, the clock, machine reach, the reply plan.
  const messages: ProviderMessage[] = []
  if (memoryContext) {
    messages.push(coverProviderInputComponent({
      content: memoryContext,
      role: 'system',
    }, 'memory'))
  }

  // Checkpoint notes carry their own untrusted framing (§5).
  if (options.checkpointNotes) {
    messages.push(coverProviderInputComponent(
      { content: options.checkpointNotes, role: 'system' },
      'admitted_checkpoint',
    ))
  }
  if (options.approvalInstruction) {
    messages.push(coverProviderInputComponent(
      { content: options.approvalInstruction, role: 'system' },
      'prompt_system',
    ))
  }
  // Beside the checkpoint notes and for the same reason: server-authored
  // context that carries its own untrusted framing.
  if (options.emailConversation) {
    messages.push(coverProviderInputComponent(
      { content: options.emailConversation, role: 'system' },
      'conversation',
    ))
  }

  // The clock is volatile by nature, so it never enters the anchor — which
  // must stay byte-identical across runs for provider prompt caching, and is
  // what `buildPromptCacheKey` hashes. It is still rounded down to the hour:
  // a run's later calls repeat this message, and so does a run resumed from
  // its checkpoint.
  const now = options.now ?? new Date()
  const hourStart = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000)
  messages.push(coverProviderInputComponent({
    content:
      `Current date and time: ${hourStart.toISOString()} (UTC, rounded down to `
      + 'the hour). When the user gives a relative or wall-clock time, resolve it '
      + 'against this; treat wall-clock times as UTC unless the user states a '
      + 'timezone.',
    role: 'system',
  }, 'prompt_system'))

  // Machine reach rides behind the clock: a carried lease moves its window on
  // every run, so these facts are the most volatile system text there is and
  // must never enter the anchor, or every follow-up would miss the cache.
  const executorReach = buildExecutorReachBlock(options.executorReach ?? null)
  if (executorReach) {
    const content = 'Executors are connected computers on which your assigned tools run commands and local apps. '
      + executorReach
    messages.push(coverProviderInputComponent({ content, role: 'system' }, 'prompt_system'))
  }
  if (options.replyPlan) {
    messages.push(coverProviderInputComponent(
      { content: options.replyPlan, role: 'system' },
      'prompt_system',
    ))
  }

  // Block 7: one authoritative delivery fact beside the current request, after
  // historical assistant claims. The stable cache anchor stays unchanged.
  const turn: ProviderMessage[] = [coverProviderInputComponent({
    role: 'system', content: replyDeliveryInstruction(context.replyRootMessageId),
  }, 'prompt_system')]
  if (currentTurn) turn.push(currentTurn)
  if (shouldAppendPrompt) {
    turn.push(coverProviderInputComponent(
      { content: prompt.trim(), role: 'user' },
      'direct_prompt',
    ))
  }

  // The API and composer intercept credentials before persistence. This final
  // provider boundary is defence in depth for non-chat injections (email,
  // checkpoints, memory, tool-fed prompts): even a bypassed value is replaced
  // before any inference provider receives it. Redacted per segment, so the
  // laid-out messages are the objects a marker names.
  return [
    { id: 'anchor', messages: anchor.map(redactMessageContent), stability: 'prefix' },
    { id: 'conversation', messages: turns.map(redactMessageContent), stability: 'prefix' },
    { id: 'run', messages: messages.map(redactMessageContent), stability: 'run' },
    { id: 'turn', messages: turn.map(redactMessageContent), stability: 'turn' },
  ]
}

/**
 * The window's turns shared into its room, and who shared each
 * (`resolveRoomSharedMessages`) — asked only for a viewer who reads the room:
 * a member of it, or anyone in the organisation for an open room (public, not
 * a DM, not a system conversation). An autonomous viewer reads no shared post.
 */
const roomSharedTurns = async (
  prisma: PrismaClient,
  organizationId: string,
  viewer: DisclosureViewer,
  turns: ReadonlyArray<{
    agentId: string | null
    basisScopes: ReadonlyArray<{ scopeId: string; scopeType: string }>
    disclosureSources: ReadonlyArray<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
    id: string
    thread: { channel: { id: string; systemChannelType: string | null; type: string; visibility: string } }
  }>,
): Promise<Map<string, string>> => {
  const restricted = turns.filter((turn) => turn.basisScopes.length > 0)
  const channel = restricted[0]?.thread.channel
  if (!channel || (viewer.kind !== 'user' && viewer.kind !== 'agent')) return new Map()
  const openRoom = channel.visibility === 'public' && channel.type === 'standard' && !channel.systemChannelType
  const member = viewer.scopes.some((scope) => scope.scopeType === 'channel' && scope.scopeId === channel.id)
  if (!openRoom && !member) return new Map()
  return resolveRoomSharedMessages(prisma, {
    channelId: channel.id,
    messages: restricted.map((turn) => ({
      agentId: turn.agentId,
      basis: turn.basisScopes,
      disclosureSources: turn.disclosureSources,
      messageId: turn.id,
    })),
    organizationId,
  })
}

export const loadConversation = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    // The one FileService chokepoint, so the window's images can be inlined for
    // a vision-capable model. Omit it and turns still name their attachments.
    files?: FileService
    // Reply-thread placement (#233): when set, the window is scoped to that root
    // message and its replies, so a run answering inside a reply thread sees
    // that thread's context rather than the whole channel thread.
    rootMessageId?: string | undefined
    threadId: string
    /**
     * A `ticket.work` run's agent: the window is then only that agent's own
     * replies and the steer messages people who can edit the board wrote in
     * the work thread (`ticketWorkConversationWhere`).
     */
    ticketWorkAgentId?: string
    /**
     * Who this window is being assembled for. Required, not optional: a new
     * caller must decide rather than silently bypass the predicate. Autonomous
     * runs pass `{ kind: 'autonomous' }` and see only unrestricted turns.
     */
    viewer: DisclosureViewer
    /**
     * The run's provenance sink. Admitted turns' bases are unioned into it so a
     * reply derived from the transcript inherits their restriction.
     */
    consumedSources: ConsumedSourceSink
    /**
     * Set for a run that reads its room as the room does (`readsRoomHistoryAsRoom`):
     * what admitting a turn's lineage would add to the run's reply basis
     * (`addedReplyRestriction`). A turn that would add anything is withheld
     * like one the viewer cannot read, so the room's own history is never what
     * restricts such a run's post.
     */
    addedRestriction?: (scopes: readonly BasisScope[]) => readonly BasisScope[]
  },
): Promise<StoredConversationMessage[]> => {
  // Exclude internal `system`-role messages (e.g. a PA scheduled kickoff
  // prompt) so they never leak into the model's conversation window. The
  // current run still receives its prompt directly via payload.messageId.
  const where = {
    threadId: input.threadId,
    role: { not: 'system' as const },
    ...(input.rootMessageId
      ? { OR: [{ id: input.rootMessageId }, { rootMessageId: input.rootMessageId }] }
      : {}),
    ...(input.ticketWorkAgentId ? { AND: [ticketWorkConversationWhere(input.ticketWorkAgentId)] } : {}),
  }
  // The window's size comes from the conversation's length, so its first
  // message stays put between advances (`conversation-window.ts`).
  const total = await prisma.message.count({ where })
  const messages = await prisma.message.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      content: true,
      role: true,
      agentId: true,
      metadata: true,
      onBehalfOfUserId: true,
      userId: true,
      // Live agent name — resolved via the FK join at run time, so an agent
      // rename is always reflected and no stale name is ever baked into the
      // prompt path.
      agent: { select: { name: true } },
      basisScopes: { select: { scopeType: true, scopeId: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      thread: {
        select: {
          channel: { select: { id: true, systemChannelType: true, type: true, visibility: true } },
        },
      },
    },
    take: conversationWindowSize(total),
  })

  const ordered = messages.reverse()

  // Disclosure predicate. A turn the viewer cannot satisfy becomes a fixed
  // server-authored placeholder rather than vanishing: a silent gap makes the
  // model invent continuity across a hole it cannot see.
  const partitioned = partitionByDisclosure(ordered, input.viewer)
  // A post shared into this room is the room's to read: someone who reads the
  // room reads it here even when it is beyond their own reach, and its lineage
  // is admitted as shared into this room, so a reply built on it is the room's
  // too (`roomShareOf`) while the source behind it stays shut. Only for a
  // person's own turn: a run no person is live in keeps withholding it below,
  // so a scheduled post never carries a shared post's source anywhere.
  const roomShared = input.addedRestriction === undefined
    ? await roomSharedTurns(prisma, input.organizationId, input.viewer, ordered)
    : new Map<string, string>()
  const sharedIntoRoom = (message: (typeof ordered)[number]): boolean => roomShared.has(message.id)
  const visible = [...partitioned.visible, ...partitioned.withheld.filter(sharedIntoRoom)]
  const stillWithheld = partitioned.withheld.filter((message) => !sharedIntoRoom(message))
  // A run reading its room as the room does also withholds what it may read
  // but the room may not. Every turn here is in the run's own channel, which
  // its destination implies; a private source elsewhere is what would add.
  const addsRestriction = (message: (typeof ordered)[number]): boolean =>
    input.addedRestriction !== undefined && input.addedRestriction([
      ...message.basisScopes,
      ...message.disclosureSources.map((source) => ({ scopeId: source.sourceChannelId, scopeType: 'channel' })),
    ]).length > 0
  // A shared post is already the room's, so it never counts as adding.
  const restricting = new Set(visible
    .filter((message) => !sharedIntoRoom(message) && addsRestriction(message))
    .map((message) => message.id))
  const readable = visible.filter((message) => !restricting.has(message.id))
  const withheldIds = new Set([
    ...stillWithheld.map((message) => message.id),
    ...restricting,
  ])

  // Transitive inheritance. A reply built from the transcript rather than from
  // retrieval would otherwise compute an empty basis, so "summarise that" would
  // launder a restricted turn into an unrestricted one in a single turn. Every
  // admitted turn's basis therefore joins the run's sink, and anything this run
  // writes inherits it.
  for (const message of readable) {
    const lineage = conversationTurnLineage(message, message.thread.channel)
    const sharedBy = roomShared.get(message.id)
    if (sharedBy) {
      input.consumedSources.addRoomSharedTurn(lineage, sharedBy)
      continue
    }
    input.consumedSources.addAll(lineage.basisScopes)
    for (const source of lineage.disclosureSources) {
      input.consumedSources.addPrivateConversationSource(source)
    }
  }

  // Attachments and inlined images are loaded only for admitted turns — a
  // withheld turn must not leak through its images or its attachment inventory.
  const readableIds = readable.map((message) => message.id)
  const attachments = await loadMessageAttachments(prisma, input.organizationId, readableIds)
  const cardNotes = await loadMessageCardNotes(prisma, input.organizationId, readableIds)
  const images = input.files
    ? await loadInlineImages(input.files, input.organizationId, readableIds, attachments)
    : new Map<string, ProviderImage[]>()

  return ordered.map((message) => {
    if (withheldIds.has(message.id)) {
      return {
        content: WITHHELD_MESSAGE_PLACEHOLDER,
        role: message.role,
        authorAgentId: null,
        authorAgentName: null,
      }
    }
    const note = describeAttachments(attachments.get(message.id) ?? [])
    const cardNote = cardNotes.get(message.id)
    const inlined = images.get(message.id)
    return {
      content: message.content,
      id: message.id,
      role: message.role,
      authorAgentId: message.agentId,
      authorAgentName: message.agent?.name ?? null,
      ...(note ? { attachmentNote: note } : {}),
      ...(cardNote ? { cardNote } : {}),
      ...(inlined?.length ? { images: inlined } : {}),
    }
  })
}
