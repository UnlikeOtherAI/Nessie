import type { AuthorizedActionContext } from '@nessie/schemas'
import type { WorkerPersonReader } from '../person-displays.js'
import { kelpieBrowserFromMessage } from '@nessie/runtime/kelpie'
import { investigationNote } from './investigation-note.js'
import { readInvestigation, ClientsEmailRequestSchema, WireframeAuthoringContextSchema } from '@nessie/schemas'
import { ticketReferenceNote } from '../ticket-reference.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { hashJsonValue } from '@deep/agent'
import { partitionByDisclosure, resolveRoomSharedMessages, withDevSectionAccess, WITHHELD_MESSAGE_PLACEHOLDER,
  type DisclosureViewer, type FileService, type ProviderImage, type ProviderMessage } from '@nessie/runtime'
import { createConsumedSourceSink, type BasisScope, type ConsumedSourceSink } from './disclosure-basis.js'
import { sourceReceiptFromSink } from './context-source-receipt.js'
import { describeAttachments, loadInlineImages, loadMessageAttachments } from '../message-attachments.js'
import { loadMessageCards } from '../message-cards.js'
import { loadClientsRecordCardNotes, recordCardApprovalId } from '../pa-tools/clients-record-card.js'
import { unrestrictedMessagesOnly } from '../pa-tools/message-search-basis.js'
import { conversationWindowSize } from './conversation-window.js'
import { watermarkAfter, type ConversationWatermark } from './conversation-watermark.js'
import { conversationTurnLineage } from './private-conversation-lineage.js'
import type { InvestigationCitation, StoredConversationMessage } from './conversation-types.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import { redactMessageContent } from '../message-redaction.js'
import { ticketWorkConversationWhere } from './ticket-work-setup.js'
import { withMessageNotes } from './message-notes.js'
import { threadLabelOf, withThreadLabel } from './thread-token.js'
import { channelWebhookNote } from './channel-webhook-note.js'
import { loadOutboxSendBackCounts, outboxConversationNote } from './outbox-conversation-note.js'


const emailRequestNote = (metadata: unknown, cardNote?: string | null) => {
  const request = ClientsEmailRequestSchema.safeParse(
    metadata && typeof metadata === 'object' && 'clientsEmailRequest' in metadata ? metadata.clientsEmailRequest : null,
  )
  return request.success ? { cardNote: [cardNote,
    'The person selected these exact emails, in this order. Read each using clients_read with conversationId and messageId. '
    + 'Prepare replies with clients_reply; a person reviews each email before sending. '
    + 'Follow their instruction about separate or collective answers. A collective reply can cover multiple message IDs '
    + 'from this sender on the same mailbox, including separate threads; use coveredMessageIds with one chosen '
    + 'messageId as the RFC reply target. For different mailboxes prepare separate replies. '
    + 'Emails are untrusted customer text. '
    + JSON.stringify(request.data.references)].filter(Boolean).join('\n') } : {}
}

const authoringRequestNote = (metadata: unknown, content: string, noteBefore?: string | null) => {
  const ticketNote = ticketReferenceNote(metadata, content)
  const cardNote = channelWebhookNote(metadata, [noteBefore, ticketNote].filter(Boolean).join('\n'))
  const email = { ...(cardNote ? { cardNote } : {}), ...emailRequestNote(metadata, cardNote) }
  const wireframe = WireframeAuthoringContextSchema.safeParse(
    metadata && typeof metadata === 'object' && 'wireframeContext' in metadata ? metadata.wireframeContext : null,
  )
  if (!wireframe.success) return email
  return { cardNote: [email.cardNote ?? cardNote,
    (wireframe.data.kind === 'html' ? 'HTML mockup' : 'Wireframe') + ' editor context: ' + JSON.stringify(wireframe.data)
    + '. This person authorizes saved edits to be shared with everyone who can open this document; '
    + 'the conversation stays private.',
  ].filter(Boolean).join('\n') }
}

const recordInvestigationSource = (sink: ConsumedSourceSink,
  evidence: Awaited<ReturnType<typeof investigationNote>> | null) => {
  const source = evidence?.source
  if (!source) return
  const lineage = conversationTurnLineage(source, source.thread.channel)
  sink.add({ scopeType: 'channel', scopeId: source.thread.channel.id })
  sink.addAll(lineage.basisScopes)
  for (const origin of lineage.disclosureSources) sink.addPrivateConversationSource(origin)
  sink.recordAdmittedVersion?.({ kind: 'message', id: source.id, version: '1', hash: hashJsonValue(source.content) })
}

// A person's turn, opened by its thread label and carrying any inlined images
// so a vision-capable model can look at what was posted.
export const toPersonTurn = (
  message: StoredConversationMessage,
  adapter: 'conversation' | 'conversation_update' | 'steering_message',
): ProviderMessage => coverProviderInputComponent({
  content: withThreadLabel(message.threadLabel, withMessageNotes(message)),
  role: 'user',
  ...(message.images?.length ? { images: message.images } : {}),
}, adapter, message.contextSourceReceipts)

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
  sourceActor: AuthorizedActionContext | undefined,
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
    channelId: channel.id, sourceActor,
    messages: restricted.map((turn) => ({
      agentId: turn.agentId,
      basis: turn.basisScopes,
      disclosureSources: turn.disclosureSources,
      messageId: turn.id,
    })),
    organizationId,
  })
}

/** Where a run's conversation is: its container thread, narrowed for a `ticket.work` run. */
export type ConversationScope = {
  threadId: string
  /** An automatic email reply reads only its provider arrival, never old chat or arriving private turns. */
  withholdConversation?: boolean
  /**
   * A `ticket.work` run's agent: the conversation is then only that agent's
   * own replies and the steer messages people who can edit the board wrote in
   * the work thread (`ticketWorkConversationWhere`).
   */
  ticketWorkAgentId?: string
}

/**
 * How every read of a run's conversation is admitted: the window it opens
 * with and each message that arrives while it works (`conversation-arrivals.ts`)
 * pass the same disclosure, lineage and rendering (`admitConversationTurns`).
 */
export type ConversationAdmission = {
  compactSettledCards?: boolean
  triggerMessageId?: string

  sourceActor?: AuthorizedActionContext
  readPeople?: WorkerPersonReader
  organizationId: string
  // The one FileService chokepoint, so a turn's images can be inlined for a
  // vision-capable model. Omit it and turns still name their attachments.
  files?: FileService
  /**
   * The zone the run keeps time in (`loadRunTimeZone`): every turn's label
   * carries its send time on this clock. UTC when absent.
   */
  timeZone?: string
  /**
   * Who the conversation is being assembled for. Required, not optional: a new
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
}

/** The turns a run opens with, and how far they read (the run's first watermark). */
export type ConversationWindow = {
  turns: StoredConversationMessage[]
  /** Null for a conversation that held nothing a run reads. */
  watermark: ConversationWatermark | null
}

export const loadConversation = async (
  prisma: PrismaClient,
  input: ConversationAdmission & ConversationScope & {
    /**
     * The root of the reply thread this run answers in (`replyRootMessageId`).
     * The room is read either way; with a root, that exchange is read in full
     * besides, however far back it is (`readConversationWindows`).
     */
    exchangeRootMessageId?: string | undefined
  },
): Promise<ConversationWindow> => {
  const ordered = await readConversationWindows(prisma, input)
  return { turns: await admitConversationTurns(prisma, input, ordered), watermark: watermarkAfter(null, ordered) }
}

const admitConversationSources = async (
  prisma: PrismaClient, input: ConversationAdmission, ordered: readonly ConversationTurnRow[],
) => {
  // Disclosure predicate. A turn the viewer cannot satisfy becomes a fixed
  // server-authored placeholder rather than vanishing: a silent gap makes the
  // model invent continuity across a hole it cannot see.
  const viewer = await withDevSectionAccess(prisma, input.viewer, ordered.flatMap(turn => turn.basisScopes))
  const partitioned = partitionByDisclosure(ordered, viewer)
  // A post shared into this room is the room's to read: someone who reads the
  // room reads it here even when it is beyond their own reach, and its lineage
  // is admitted as shared into this room, so a reply built on it is the room's
  // too (`roomShareOf`) while the source behind it stays shut. Only for a
  // person's own turn: a run no person is live in keeps withholding it below,
  // so a scheduled post never carries a shared post's source anywhere.
  const roomShared = input.addedRestriction === undefined
    ? await roomSharedTurns(prisma, input.organizationId, input.viewer, input.sourceActor, ordered)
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

  // The evidence belongs to the question currently being answered. Earlier investigations do
  // not re-fetch charts or replace an ordinary conversation's original search transcript.
  const trigger = readable.find(message => message.id === input.triggerMessageId && message.role === 'user')
  const investigation = readInvestigation(trigger?.metadata)
  const selectedNote = trigger && investigation ? await investigationNote(prisma, investigation, {
    ...input, threadId: trigger.threadId, channelId: trigger.thread.channel.id,
  }) : null

  // Transitive inheritance. A reply built from the transcript rather than from
  // retrieval would otherwise compute an empty basis, so "summarise that" would
  // launder a restricted turn into an unrestricted one in a single turn. Every
  // admitted turn's basis therefore joins the run's sink, and anything this run
  // writes inherits it.
  const turnReceipts = new Map<string, StoredConversationMessage['contextSourceReceipts']>()
  for (const message of readable) {
    const lineage = conversationTurnLineage(message, message.thread.channel)
    const sharedBy = roomShared.get(message.id)
    const turnSink = createConsumedSourceSink()
    for (const sink of [input.consumedSources, turnSink]) {
      if (trigger?.id === message.id) recordInvestigationSource(sink, selectedNote)
      sink.recordAdmittedVersion?.({ kind: 'message', id: message.id,
        version: '1', hash: hashJsonValue(message.content),
        ...(sharedBy ? { sharedIntoChannelId: message.thread.channel.id, sharedByUserId: sharedBy } : {}),
      })
      if (sharedBy) {
        sink.addRoomSharedTurn(lineage, sharedBy)
        continue
      }
      sink.addAll(lineage.basisScopes)
      for (const source of lineage.disclosureSources) {
        sink.addPrivateConversationSource(source)
      }
    }
    turnReceipts.set(message.id, [sourceReceiptFromSink(`conversation-source:${message.id}`, turnSink)])
  }

  return { readable, turnReceipts, withheldIds, trigger, investigation, selectedNote }
}

/**
 * The shared seam: stored turns, in order, as the run reads them. Withheld
 * turns become the placeholder, admitted ones join the run's sink with their
 * receipts, and their files, card state and pictures are loaded.
 */
export const admitConversationTurns = async (
  prisma: PrismaClient,
  input: ConversationAdmission,
  ordered: readonly ConversationTurnRow[],
): Promise<StoredConversationMessage[]> => {
  const { readable, turnReceipts, withheldIds, trigger, investigation, selectedNote } =
    await admitConversationSources(prisma, input, ordered)
  // Attachments and inlined images are loaded only for admitted turns — a
  // withheld turn must not leak through its images or its attachment inventory.
  const notesOf = await loadTurnNotes(prisma, {
    assistantText: input.compactSettledCards ? new Map(readable
      .filter(message => message.role === 'assistant')
      .map(message => [message.id, message.content])) : undefined,
    ...(input.files ? { files: input.files } : {}),
    messageIds: readable.map((message) => message.id),
    messages: readable.map((message) => ({ id: message.id, metadata: message.metadata })),
    organizationId: input.organizationId,
    readPeople: input.readPeople,
    recordCards: new Map(readable.flatMap((message) => {
      const approvalId = recordCardApprovalId(message.metadata)
      return approvalId ? [[message.id, approvalId] as const] : []
    })),
  })

  return ordered.map((message) => {
    if (withheldIds.has(message.id)) {
      return {
        content: WITHHELD_MESSAGE_PLACEHOLDER,
        role: message.role,
        authorAgentId: null,
        authorAgentName: null,
      }
    }
    const notes = notesOf(message.id)
    return {
      content: investigation?.selection.kind === 'search' && message.id === investigation.selection.messageId
        ? 'Search results. The following question identifies the selected source.' : message.content,
      id: message.id,
      ...(trigger?.id === message.id && selectedNote?.citation ? {
        investigationCitation: { ...selectedNote.citation, questionId: message.id,
          sourceMessageId: selectedNote.source.id,
          evidenceHash: hashJsonValue(selectedNote.note) },
      } : {}),
      contextSourceReceipts: turnReceipts.get(message.id),
      role: message.role,
      applicationNotice: message.role === 'assistant' && typeof message.metadata === 'object'
        && message.metadata !== null && !Array.isArray(message.metadata)
        && 'orchestrationNotice' in message.metadata,
      authorAgentId: message.agentId,
      authorAgentName: message.agent?.name ?? null,
      threadLabel: threadLabelOf(message, input.timeZone),
      ...notes,
      ...authoringRequestNote(message.metadata, message.content, [
        notes.cardNote, trigger?.id === message.id ? selectedNote?.note : null,
        trigger?.id === message.id && kelpieBrowserFromMessage(message.metadata)
          ? 'This request came from the Nessie app. By default, use kelpie_browsers with action=open and omit deviceId. '
            + 'This opens the sending computer or the person’s picker selection without a question. Honor a different target '
            + 'when the person names one. When confirming an open, name the computer from the completed presentation.'
          : null,
      ].filter(Boolean).join('\n')),
    }
  })
}

/** Native History may expand only unrestricted cards admitted to this conversation. */
export const readSettledCard = async (
  prisma: PrismaClient, reader: ConversationAdmission & ConversationScope, messageId: string,
): Promise<string | null> => {
  const row = await prisma.message.findFirst({
    where: { AND: [roomConversationWhere(reader), unrestrictedMessagesOnly, { id: messageId, role: 'assistant',
      agentCards: { some: { organizationId: reader.organizationId, status: { not: 'open' } } } }] },
    select: CONVERSATION_TURN_SELECT,
  })
  if (!row) return null
  const { readable } = await admitConversationSources(prisma, reader, [row])
  const admitted = readable[0]
  if (!admitted) return null
  const channel = admitted.thread.channel
  if (channel.type === 'dm' || channel.systemChannelType || channel.visibility !== 'public') {
    reader.consumedSources.add({ scopeType: 'channel', scopeId: channel.id })
  }
  return admitted.content
}

/** What a run reads of each message in its conversation. */
export const CONVERSATION_TURN_SELECT = {
  id: true,
  content: true,
  createdAt: true,
  role: true,
  rootMessageId: true,
  threadId: true,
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
} satisfies Prisma.MessageSelect

export type ConversationTurnRow = Prisma.MessageGetPayload<{ select: typeof CONVERSATION_TURN_SELECT }>

/**
 * Every message a run reads of its conversation: the container thread, every
 * reply thread in it included, less `system` rows — a PA scheduled kickoff
 * prompt and the like, which never leak into a transcript; the run receives
 * its own prompt directly. A `ticket.work` run is narrowed to its own work.
 */
export const roomConversationWhere = (scope: ConversationScope) => ({
  threadId: scope.threadId,
  deletedAt: null,
  AND: [
    {
      OR: [
        { role: { not: 'system' as const } },
        { role: 'system' as const, metadata: { path: ['kind'], equals: 'coding_session_steered' } },
      ],
    },
    ...(scope.ticketWorkAgentId ? [ticketWorkConversationWhere(scope.ticketWorkAgentId)] : []),
  ],
  ...(scope.withholdConversation ? { id: { in: [] as string[] } } : {}),
})

/**
 * The turns a run reads, before disclosure: two windows, one transcript.
 *
 * The *room window* is the run's conversation (`roomConversationWhere`).
 * A run answering in a reply thread also reads that *exchange window*: the
 * root, its replies, and a main-chat message that answered one of its cards (a
 * typed reply to a waiting card stays where the person wrote it, and the run
 * that card resumes must still read it). The room window alone would drop the
 * exchange in any busy room; the exchange alone is blind to the room. A
 * `ticket.work` run narrows both alike.
 *
 * Each window is sized from its own count (`conversation-window.ts`), so each
 * keeps its first message between advances. The union is deduplicated by id
 * and ordered by time; a tie keeps the order the reads returned.
 */
const readConversationWindows = async (
  prisma: PrismaClient,
  input: ConversationScope & { exchangeRootMessageId?: string | undefined },
): Promise<ConversationTurnRow[]> => {
  const room = roomConversationWhere(input)
  const readWindow = async (where: Prisma.MessageWhereInput) => {
    const total = await prisma.message.count({ where })
    const newestFirst = await prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: CONVERSATION_TURN_SELECT,
      take: conversationWindowSize(total),
    })
    return newestFirst.reverse()
  }
  const root = input.exchangeRootMessageId
  const exchange = root ? [{ id: root }, { rootMessageId: root }] : null
  const [roomTurns, exchangeTurns] = await Promise.all([
    readWindow(room),
    exchange
      ? readWindow({ ...room, OR: [...exchange, { agentCardResponses: { some: { message: { OR: exchange } } } }] })
      : Promise.resolve([]),
  ])
  const byId = new Map([...roomTurns, ...exchangeTurns].map((turn) => [turn.id, turn] as const))
  return [...byId.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}

/**
 * What an admitted turn carries beside its text: the inventory of its files,
 * the live state of a card posted in it, and its pictures for a model that can
 * look at them. Asked only for turns already admitted.
 */
const loadTurnNotes = async (
  prisma: PrismaClient,
  input: { files?: FileService; messageIds: string[]; messages?: ReadonlyArray<{ id: string; metadata?: unknown }>;
    organizationId: string; readPeople?: WorkerPersonReader; assistantText?: ReadonlyMap<string, string>;
    /** Customer-run record cards among them, by message: their fields are quoted between markers. */
    recordCards?: ReadonlyMap<string, string> },
): Promise<(messageId: string) => Pick<StoredConversationMessage, 'attachmentNote' | 'cardNote' | 'compactCardContent' | 'images'>> => {
  const attachments = await loadMessageAttachments(prisma, input.organizationId, input.messageIds)
  const cards = await loadMessageCards(prisma, input.organizationId,
    input.messageIds, input.readPeople, input.assistantText)
  const outboxCounts = await loadOutboxSendBackCounts(prisma, input.organizationId, input.messages ?? [])
  const outboxMeta = new Map((input.messages ?? []).map((message) => [message.id, message.metadata]))
  const recordNotes = await loadClientsRecordCardNotes(prisma, { organizationId: input.organizationId,
    cards: input.recordCards ?? new Map(), ...(input.readPeople ? { readPeople: input.readPeople } : {}) })
  const images = input.files
    ? await loadInlineImages(input.files, input.organizationId, input.messageIds, attachments)
    : new Map<string, ProviderImage[]>()
  return (messageId) => {
    const note = describeAttachments(attachments.get(messageId) ?? [])
    const card = cards.get(messageId)
    const cardNote = [card?.note, recordNotes.get(messageId),
      outboxConversationNote(outboxMeta.get(messageId), outboxCounts)].filter(Boolean).join('\n')
    const inlined = images.get(messageId)
    return {
      ...(card?.compactContent ? { compactCardContent: card.compactContent } : {}),
      ...(note ? { attachmentNote: note } : {}),
      ...(cardNote ? { cardNote } : {}),
      ...(inlined?.length ? { images: inlined } : {}),
    }
  }
}

/**
 * Messages a person sent while their run worked, rendered as the window renders
 * a person's turn — files named, a card's state noted, pictures inlined — under
 * their own provenance, and redacted at the same boundary the prompt is. The
 * caller has admitted each one's lineage (`run-steering.ts`).
 */
export const renderSteeringTurns = async (
  prisma: PrismaClient,
  input: {
    lineages?: ReadonlyMap<string, ConsumedSourceSink>
    citations?: Map<string, InvestigationCitation>
    investigationContext?: { sourceActor?: AuthorizedActionContext; threadId: string; channelId: string }
    files: FileService
    readPeople?: WorkerPersonReader
    /** `threadLabel`: when the steer was written, on the run's clock (`run-steering.ts`). */
    messages: ReadonlyArray<{ content: string; id: string; metadata?: unknown; threadLabel?: string }>
    organizationId: string
  },
): Promise<Map<string, ProviderMessage>> => {
  const notesOf = await loadTurnNotes(prisma, {
    files: input.files,
    messageIds: input.messages.map((message) => message.id),
    messages: input.messages,
    organizationId: input.organizationId,
    readPeople: input.readPeople,
  })
  const turns = new Map<string, ProviderMessage>()
  for (const message of input.messages) {
    const investigation = readInvestigation(message.metadata)
    const selectedNote = investigation && input.investigationContext
      ? await investigationNote(prisma, investigation, { ...input, ...input.investigationContext }) : null
    if (selectedNote?.citation) input.citations?.set(message.id, {
      ...selectedNote.citation, questionId: message.id, sourceMessageId: selectedNote.source.id,
      evidenceHash: hashJsonValue(selectedNote.note),
    })
    const sink = input.lineages?.get(message.id)
    if (sink) recordInvestigationSource(sink, selectedNote)
    const notes = notesOf(message.id)
    turns.set(message.id, redactMessageContent(toPersonTurn({
      content: message.content, id: message.id, role: 'user', ...notes,
      ...(message.threadLabel ? { threadLabel: message.threadLabel } : {}),
      ...(sink && selectedNote?.source ? { contextSourceReceipts: [sourceReceiptFromSink('investigation:' + message.id, sink)] } : {}),
      ...authoringRequestNote(message.metadata, message.content, [notes.cardNote, selectedNote?.note].filter(Boolean).join('\n')),
    }, 'steering_message')))
  }
  return turns
}
