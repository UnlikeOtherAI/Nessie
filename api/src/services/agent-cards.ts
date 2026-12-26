import { canReadCardMessage, cardMessageAccessSelect } from './agent-card-message-access.js'
import { clientsQuestionDelivery } from './clients-question-delivery.js'
import { isPrivateBrowserHome } from '@nessie/browser-cloud'
import { browserSignInProgress } from './browser-sign-in-progress.js'
import { type Prisma, type PrismaClient } from '@prisma/client'
import { applyReplyBookkeeping } from '@nessie/runtime'
import {
  MailComposeCardRecordSchema,
  AgentCardResponseMetadataSchema,
  AgentCardSpecSchema,
  AgentPortraitCardRequestSchema,
  portraitCardJobKey,
  BrowserSignInCardRecordSchema,
  PreparedCardActionsSchema,
  parseChannelId,
  parseThreadId,
  type AgentCardPresenter,
  type AgentCardSpec,
  type AuthorizedActionContext,
  type BrowserSignInCardRecord,
  type PreparedCardActionSummary,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import {
  isAgentCardChatAnswer,
  presentAgentCardBlocks,
  renderAgentCardResponseText,
  validateAgentCardSubmission,
  AgentCardValueError,
  type AgentCardValue,
  type TicketPersonNames,
} from '@nessie/team-admin'

import { toInputJson } from '../db/prisma-json.js'
import { findThreadForUser } from './message-read-state.js'
import { nessieSupportRequestOf, presentNessieSupportCard } from './nessie-support-card.js'

/**
 * Reading and answering an agent chat card.
 *
 * The row is the authority for everything mutable; the message carries only
 * its id. Every read here is viewer-scoped and an unreadable card is shaped
 * exactly like an absent one — a card id is a global UUID, so a thread gate
 * alone would leak across organisations.
 *
 * Design: docs/plans/2026-09-01-agent-chat-cards.md
 */

export type LoadedAgentCard = NonNullable<Awaited<ReturnType<typeof loadReadableCard>>>

/**
 * A card the viewer may see at all: same organisation, a thread they can
 * reach, and the card message's own disclosure basis satisfied. Failure is
 * always `null` so the route can answer one indistinguishable 404.
 */
export const loadReadableCard = async (
  prisma: PrismaClient,
  input: {
    cardId: string
    sourceActor?: AuthorizedActionContext
    organizationId: string
    /** The reader's selected team. */
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userId: string
  },
) => {
  const card = await prisma.agentCard.findFirst({
    select: {
      agent: { select: { id: true, name: true, role: true, systemPrompt: true } },
      agentId: true,
      // Load-bearing for the press announcement, not decoration: a delegated
      // system DM (the Personal Assistant's, or a global agent's home) is
      // announced to the channel scope alone, and a press that published the
      // organization scope too would put the response preview in front of the
      // whole organisation (docs/standards/disclosure-boundaries.md).
      channel: { select: { systemChannelType: true, visibility: true } },
      channelId: true,
      executorAccessChangeId: true,
      executorWorkspacePromotionId: true,
      createdAt: true,
      expiresAt: true,
      id: true,
      message: { select: cardMessageAccessSelect },
      messageId: true,
      organizationId: true,
      resolutionOwnAnswers: true,
      resolutionValues: true,
      responseMessageId: true,
      run: { select: { id: true, threadId: true } },
      browserLogin: true,
      modelReplacement: true,
      mailCompose: true,
      portraitRequest: true,
      preparedActions: true,
      supportReport: true,
      clientsQuestionCard: true,
      resumeState: true,
      resolvedActionKey: true,
      resolvedAt: true,
      resolvedBy: { select: { id: true } },
      respondentUserIds: true,
      secretOutcomes: true,
      spec: true,
      status: true,
      threadId: true,
      waitRunId: true,
    },
    where: { id: input.cardId, organizationId: input.organizationId },
  })
  if (!card) return null

  const thread = await findThreadForUser(
    prisma,
    card.threadId,
    input.userId,
    input.organizationId,
    input.teamId,
    input.uoaIdentity, undefined, input.sourceActor,
  )
  if (!thread) return null

  if (!await canReadCardMessage(prisma, card, input)) return null

  return card
}

/** The browser session an agent's sign-in card names, when it is one. */
export const readBrowserSignIn = (value: unknown): BrowserSignInCardRecord | null => {
  const parsed = BrowserSignInCardRecordSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const effectiveStatus = (card: {
  expiresAt: Date | null
  status: 'open' | 'resolved' | 'expired' | 'cancelled'
}): 'open' | 'resolved' | 'expired' | 'cancelled' =>
  card.status === 'open' && card.expiresAt && card.expiresAt.getTime() <= Date.now()
    ? 'expired'
    : card.status

/**
 * The service mark. Resolved server-side from the agent's key against the app
 * catalogue under the viewer's own store floor — the model never supplies an
 * icon URL, and an upstream URL never reaches a browser.
 */
const resolveServiceIcon = async (
  prisma: PrismaClient,
  input: { organizationId: string; serviceKey: string },
): Promise<string | null> => {
  const entry = await prisma.mcpCatalogEntry.findFirst({
    select: { iconAttachmentId: true, id: true },
    where: {
      OR: [{ organizationId: null }, { organizationId: input.organizationId }],
      moderationState: { in: ['curated', 'approved'] },
      name: input.serviceKey,
      trustLevel: { not: 'blocked' },
    },
  })
  return entry?.iconAttachmentId ? `/api/v1/integrations/apps/${entry.id}/icon` : null
}

export const presentAgentCard = async (
  prisma: PrismaClient,
  card: LoadedAgentCard,
  viewerUserId: string,
  personNames: TicketPersonNames,
): Promise<AgentCardPresenter | null> => {
  const parsed = AgentCardSpecSchema.safeParse(card.spec)
  if (!parsed.success) return null
  const spec: AgentCardSpec = card.modelReplacement
    && !card.respondentUserIds.includes(viewerUserId)
    ? { ...parsed.data, blocks: parsed.data.blocks.filter((block) => block.type !== 'input') }
    : parsed.data
  const status = effectiveStatus(card)
  const portrait = AgentPortraitCardRequestSchema.safeParse(card.portraitRequest).data
  const portraitJob = portrait?.outcome === 'pending' ? await prisma.queueJob.findUnique({
    where: { idempotencyKey: portraitCardJobKey(card.id) }, select: { status: true },
  }) : null
  const portraitOutcome = portrait?.outcome === 'pending' && (!portraitJob || portraitJob.status === 'dead')
    ? 'failed' : portrait?.outcome

  // The one "is this still actionable?" decision, made here so the client
  // never has to fold status, expiry and respondent membership itself.
  const isRespondent =
    card.respondentUserIds.length === 0 || card.respondentUserIds.includes(viewerUserId)
  const action = status === 'open' && isRespondent ? ('respond' as const) : ('none' as const)

  const waitingIds = status === 'open' ? card.respondentUserIds : []
  const nameIds = [...new Set([...waitingIds, ...(card.resolvedBy ? [card.resolvedBy.id] : [])])]
  const names = nameIds.length ? await personNames(nameIds) : new Map<string, string | null>()
  const waitingFor = waitingIds.map(id => names.get(id)).filter((name): name is string => Boolean(name))
  const resolvedByName = card.resolvedBy ? names.get(card.resolvedBy.id) ?? null : null

  const secretLabels: Record<string, string> = {}
  // Where a typed value goes: a credential store, or — for a secure entry —
  // straight into a page, labelled by the host it is entered on.
  const secretDelivery: Record<string, 'store' | 'page'> = {}
  for (const block of spec.blocks) {
    if (block.type !== 'secret') continue
    secretDelivery[block.key] = block.destination.kind === 'browser_field' ? 'page' : 'store'
    if (block.destination.kind === 'browser_field') {
      const host = new URL(block.destination.origin).host
      const browser = await prisma.agentBrowser.findFirst({
        where: { id: block.destination.agentBrowserId, organizationId: card.organizationId },
        select: { principalUserId: true },
      })
      secretLabels[block.key] = browser && browser.principalUserId === null
        ? `${host}, in this team's shared browser`
        : `${host}, in your browser`
      continue
    }
    if (block.destination.kind === 'vault_secret') {
      // Named, not described: the person is about to save this under a name
      // they will see again on the Secrets screen, so the label is that name.
      secretLabels[block.key] = block.destination.scopeType === 'personal'
        ? `your Secrets, as ${block.destination.name}`
        : `this ${block.destination.scopeType}'s Secrets, as ${block.destination.name}`
      continue
    }
    if (block.destination.kind === 'dashboard_source_credential') {
      const source = await prisma.dashboardDataSource.findFirst({
        select: { name: true },
        where: {
          archivedAt: null,
          id: block.destination.sourceId,
          organizationId: card.organizationId,
        },
      })
      secretLabels[block.key] = source ? `the ${source.name} dashboard source` : 'the dashboard source'
      continue
    }
    if (block.destination.kind === 'browserbase_connection') {
      secretLabels[block.key] = block.destination.scope === 'user'
        ? 'your personal Browserbase connection'
        : block.destination.scope === 'team'
          ? 'the team Browserbase connection'
          : 'the organisation Browserbase connection'
      continue
    }
    const instance = await prisma.mcpServerInstance.findFirst({
      select: { catalogEntry: { select: { displayName: true } } },
      where: {
        id: block.destination.instanceId,
        organizationId: card.organizationId,
      },
    })
    secretLabels[block.key] = instance?.catalogEntry?.displayName ?? 'the connector'
  }

  const values = (card.resolutionValues ?? {}) as Record<string, AgentCardValue>
  const ownAnswers = (card.resolutionOwnAnswers ?? {}) as Record<string, string>
  const secretOutcomes = (card.secretOutcomes ?? {}) as Record<string, unknown>
  // Answered in words rather than by a press: no action, so no resolution.
  const chatAnswer = isAgentCardChatAnswer({ ...card, status })
    ? { at: (card.resolvedAt ?? new Date()).toISOString(), byName: resolvedByName }
    : null

  const formatPreparedCaption = (summary: PreparedCardActionSummary): string => {
    const effect = summary.effectClass === 'external'
      ? 'external action'
      : summary.effectClass === 'write'
        ? 'modifies data'
        : 'read-only'
    return `Runs: ${summary.toolTitle} (${effect})`
  }
  const parsedPrepared = PreparedCardActionsSchema.safeParse(card.preparedActions)
  const presentedActions = spec.actions.map((candidate) => {
    const summary = parsedPrepared.success ? parsedPrepared.data[candidate.key]?.summary : undefined
    return summary ? { ...candidate, preparedCaption: formatPreparedCaption(summary) } : candidate
  })

  const supportReport = nessieSupportRequestOf(card)
  return {
    ...(supportReport ? { supportReport: await presentNessieSupportCard(prisma, card, supportReport, {
      reporterName: names.get(card.respondentUserIds[0] ?? '') ?? null, userId: viewerUserId,
    }) } : {}),
    ...(portrait ? { portrait: {
      self: portrait.self, targetName: isRespondent ? portrait.targetName : '',
      ...(portraitOutcome && (!portrait.personal || isRespondent) ? { outcome: portraitOutcome } : {}),
    } } : {}),
    ...(card.clientsQuestionCard ? { clientsQuestion: true,
      clientsQuestionDelivery: await clientsQuestionDelivery(prisma, card.id) } : {}),
    ...(MailComposeCardRecordSchema.safeParse(card.mailCompose).success
      ? { mailCompose: MailComposeCardRecordSchema.parse(card.mailCompose) } : {}),
    action,
    actions: presentedActions,
    ...(card.run?.threadId === card.threadId ? { postingRunId: card.run.id } : {}),
    agentId: card.agent.id,
    agentName: card.agent.name,
    blocks: presentAgentCardBlocks(spec, secretLabels).map((block) =>
      (block.type === 'secret' ? { ...block, delivery: secretDelivery[block.key] ?? 'store' } : block)),
    browserLogin: action === 'respond'
      ? await (async () => {
        const signIn = readBrowserSignIn(card.browserLogin)
        if (!signIn) return null
        const here = await isPrivateBrowserHome(prisma, {
          agentId: card.agentId, organizationId: card.organizationId, threadId: card.threadId, userId: viewerUserId,
        })
        return {
          mode: signIn.mode, service: signIn.service, session: signIn.session,
          sites: signIn.sites ?? [], doorway: here ? 'here' as const : 'self' as const,
          channelId: here ? card.channelId : null,
          state: await browserSignInProgress(prisma, {
            agentBrowserId: signIn.agentBrowserId, agentId: card.agentId,
            userId: viewerUserId, createdAt: card.createdAt,
          }),
        }
      })()
      : null,
    cardId: card.id,
    chatAnswer,
    expiresAt: card.expiresAt?.toISOString() ?? null,
    ...(spec.message === undefined ? {} : { message: spec.message }),
    messageId: card.messageId,
    resolution:
      status === 'resolved' && card.resolvedActionKey
        ? {
            actionKey: card.resolvedActionKey,
            actionLabel:
              spec.actions.find((candidate) => candidate.key === card.resolvedActionKey)?.label
              ?? card.resolvedActionKey,
            at: (card.resolvedAt ?? new Date()).toISOString(),
            byName: resolvedByName,
            byUserId: card.resolvedBy?.id ?? null,
            ownAnswers,
            secrets: Object.fromEntries(
              Object.keys(secretOutcomes).map((key) => [key, 'provided' as const]),
            ),
            values: (portrait || supportReport) && !isRespondent ? {} : values,
          }
        : null,
    service: spec.service
      ? {
          iconUrl: await resolveServiceIcon(prisma, {
            organizationId: card.organizationId,
            serviceKey: spec.service.key,
          }),
          key: spec.service.key,
          label: spec.service.label,
        }
      : null,
    status,
    ...(spec.subtitle === undefined ? {} : { subtitle: spec.subtitle }),
    threadId: card.threadId,
    title: spec.title,
    waitingFor,
  }
}

export { AgentCardResumeStateSchema } from '@nessie/worker/parked-card'

export type RespondFailure =
  | { code: 'CARD_NOT_RESPONDENT'; message: string }
  | { code: 'CARD_NOT_OPEN'; message: string; status: string }
  | { code: 'CARD_INVALID_VALUES'; fieldKeys: string[]; message: string }
  | { code: 'CARD_SECRET_REFUSED'; message: string }

export type RespondResult =
  | { kind: 'resolved'; responseMessageId: string; resumedRunId: string | null }
  | { kind: 'failed'; failure: RespondFailure }

export { AgentCardValueError }

/**
 * Build the response message body. Server-authored from the card's own spec
 * and the validated values — never anything the client sent verbatim — and a
 * secret is reported as `provided`, never by value.
 */
export const buildResponseContent = (input: {
  actionKey: string
  ownAnswers: Record<string, string>
  secretKeys: string[]
  spec: AgentCardSpec
  values: Record<string, AgentCardValue>
}): string =>
  renderAgentCardResponseText({
    actionLabel:
      input.spec.actions.find((action) => action.key === input.actionKey)?.label ?? input.actionKey,
    ownAnswers: input.ownAnswers,
    secretKeys: input.secretKeys,
    spec: input.spec,
    values: input.values,
  })

export const buildResponseMetadata = (input: {
  actionKey: string
  cardId: string
}): Prisma.InputJsonValue =>
  toInputJson(
    AgentCardResponseMetadataSchema.parse({
      agentCardResponse: {
        actionKey: input.actionKey,
        cardId: input.cardId,
        schemaVersion: 1,
      },
    }),
  )

export const validateSubmission = (input: {
  actionKey: string
  ownAnswers: Record<string, string>
  secrets: Record<string, string>
  spec: AgentCardSpec
  values: Record<string, unknown>
}) => validateAgentCardSubmission(input)

export type CardOrchestrationPayload = {
  actorContext: AuthorizedActionContext
  channelId: ReturnType<typeof parseChannelId>
  content: string
  messageId: string
  threadId: ReturnType<typeof parseThreadId>
}

export const buildCardOrchestrationPayload = (input: {
  actorContext: AuthorizedActionContext
  agent: { id: string; name: string; role: string; systemPrompt: string | null }
  channelId: string
  content: string
  messageId: string
  threadId: string
}) => ({
  actorContext: input.actorContext,
  // Only the card's own agent is offered: a press answers the agent that
  // asked, and is not an invitation for the room's other agents to weigh in.
  channelAgents: [
    {
      id: input.agent.id,
      name: input.agent.name,
      role: input.agent.role,
      systemPrompt: input.agent.systemPrompt,
    },
  ],
  channelId: parseChannelId(input.channelId),
  content: input.content,
  messageId: input.messageId,
  role: 'user' as const,
  threadId: parseThreadId(input.threadId),
})

export const applyCardReplyBookkeeping = applyReplyBookkeeping
