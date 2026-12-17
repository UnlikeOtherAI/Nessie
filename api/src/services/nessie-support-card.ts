import {
  readCurrentUoaSelfProfile,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
} from '@nessie/runtime'
import {
  NESSIE_SUPPORT_CARD_DECLINE,
  NESSIE_SUPPORT_CARD_FIELD,
  NESSIE_SUPPORT_CARD_SEND,
  NessieSupportCardRequestSchema,
  parseThreadId,
  PERSON_MESSAGE_AUTHORSHIP,
  type AgentCardRespondResult,
  type AuthorizedActionContext,
  type NessieSupportCardPresenter,
  type NessieSupportCardRequest,
  type NessieSupportProvenance,
} from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import {
  enqueueNessieSupportRelayInTransaction,
  ensureNessieSupportHomeInTransaction,
  nessieSupportTeamId,
} from '@nessie/team-admin'

import { toInputJson } from '../db/prisma-json.js'
import type { RouteDeps } from '../routes/types.js'
import { claimOpenAgentCard } from './agent-card-claim.js'
import type { LoadedAgentCard } from './agent-cards.js'
import { emitAuditEvent } from './audit.js'
import { publishMessageNew } from './message-delivery.js'
import { requestUoaReadOf } from './request-uoa-read.js'

/*
 * A press on a Nessie Support report card (docs/standards/nessie-support.md).
 * Not now resolves the card and nothing else. Send files the report: the
 * person's own message opens (or continues) their Nessie Support direct
 * message, a feedback row records it, and a relay job files it with the
 * support team's Inbox. Neither press wakes the agent that offered the card.
 */

type Deps = Pick<RouteDeps, 'prisma' | 'realtimeHub' | 'buildChannelRealtimeScopes' | 'uoaAssuranceResolver'>

export class NessieSupportCardError extends Error {
  constructor(readonly code: 'CARD_NOT_OPEN' | 'SUPPORT_UNAVAILABLE', message: string) {
    super(message)
    this.name = 'NessieSupportCardError'
  }
}

/** The card's server-owned binding, when it is a report card. */
export const nessieSupportRequestOf = (card: { supportReport: unknown }): NessieSupportCardRequest | null =>
  NessieSupportCardRequestSchema.safeParse(card.supportReport).data ?? null

/**
 * What one viewer sees of a report card. The reporter gets the agent's draft
 * while it is open, the text they sent and the way to their direct message;
 * a teammate reading the same conversation gets the reporter's name and the
 * outcome, never the text.
 */
export const presentNessieSupportCard = async (
  prisma: PrismaClient,
  card: { id: string; respondentUserIds: string[]; resolutionValues: unknown; status: string },
  request: NessieSupportCardRequest,
  viewer: { reporterName: string | null; userId: string },
): Promise<NessieSupportCardPresenter> => {
  const reporter = card.respondentUserIds.includes(viewer.userId)
  const sent = request.outcome === 'sent'
  const replied = sent && Boolean((await prisma.feedback.findUnique({
    where: { cardId: card.id }, select: { repliedAt: true },
  }))?.repliedAt)
  const sentText = (card.resolutionValues as Record<string, unknown> | null)?.[NESSIE_SUPPORT_CARD_FIELD]
  return {
    outcome: replied ? 'replied' : request.outcome ?? (card.status === 'open' ? 'open' : 'declined'),
    reporter,
    reporterName: viewer.reporterName,
    ...(reporter && card.status === 'open' ? { draft: request.draft } : {}),
    ...(reporter && sent && typeof sentText === 'string' ? { sentText } : {}),
    ...(reporter && request.supportChannelId ? { supportChannelId: request.supportChannelId } : {}),
  }
}

const TITLE_CHARS = 120

/** The feedback title: the report's first line, cut at a word. */
const feedbackTitle = (report: string): string => {
  const line = report.split('\n').find((part) => part.trim())?.trim() ?? report.trim()
  if (line.length <= TITLE_CHARS) return line
  const cut = line.slice(0, TITLE_CHARS)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), TITLE_CHARS - 20)).trimEnd()}…`
}

/** The reporter's current name and email, from UnlikeOtherAuthenticator; their user row where no UOA session is. */
const readReporter = async (deps: Deps, actor: AuthorizedActionContext) => {
  const person = await deps.prisma.user.findUnique({
    where: { id: actor.actor.actorId },
    select: { displayName: true, email: true, uoaSub: true },
  })
  const identity = actor.actionContext.uoaIdentity
  if (identity && identity.subject === person?.uoaSub) {
    try {
      const profile = await readCurrentUoaSelfProfile(identity, {
        assuranceResolver: deps.uoaAssuranceResolver, uoaReadScope: requestUoaReadOf(actor),
      })
      return { name: profile.displayName, email: profile.email }
    } catch (error) {
      // The report still goes: Nessie Support answers in Nessie, never by email.
      if (!(error instanceof UoaOrgRequestRejectedError || error instanceof UoaOrgRequestUnavailableError)) throw error
    }
  }
  return { name: person?.displayName ?? null, email: person?.email ?? null }
}

const provenanceOf = (request: NessieSupportCardRequest, userAgent: string | undefined): NessieSupportProvenance => {
  const revision = process.env.NESSIE_SOURCE_REVISION?.trim()
  return {
    agentName: request.agentName,
    ...(revision ? { appVersion: revision.slice(0, 12) } : {}),
    ...(userAgent?.trim() ? { device: userAgent.trim().slice(0, 300) } : {}),
  }
}

const publishCardUpdate = async (deps: Deps, card: LoadedAgentCard): Promise<void> => {
  await Promise.resolve().then(() => deps.realtimeHub.publishWs(deps.buildChannelRealtimeScopes({
    channelId: card.channelId, organizationId: card.organizationId,
    systemChannelType: card.channel.systemChannelType, visibility: card.channel.visibility,
  }), { event: 'card.updated', data: { cardId: card.id, messageId: card.messageId,
    status: 'resolved', threadId: parseThreadId(card.threadId) } })).catch(() => undefined)
}

const decline = async (
  deps: Deps,
  card: LoadedAgentCard,
  request: NessieSupportCardRequest,
  actor: AuthorizedActionContext,
): Promise<AgentCardRespondResult> => {
  const claimed = await deps.prisma.$transaction(async (tx) => {
    const won = await claimOpenAgentCard(tx, card, {
      status: 'resolved', resolvedActionKey: NESSIE_SUPPORT_CARD_DECLINE, resolvedAt: new Date(),
      resolvedByUserId: actor.actor.actorId,
      supportReport: toInputJson({ ...request, outcome: 'declined' }),
    })
    if (won) await emitAuditEvent(tx, {
      action: 'agent_card.dismissed', actorContext: actor, outcome: 'success',
      resourceType: 'agent_card', resourceId: card.id, metadata: { actionKey: NESSIE_SUPPORT_CARD_DECLINE },
    })
    return won
  })
  if (!claimed) throw new NessieSupportCardError('CARD_NOT_OPEN', 'This card has already been answered.')
  await publishCardUpdate(deps, card)
  return { cardId: card.id, status: 'dismissed' }
}

const send = async (
  deps: Deps,
  card: LoadedAgentCard,
  request: NessieSupportCardRequest,
  input: { actor: AuthorizedActionContext; report: string; userAgent?: string },
): Promise<AgentCardRespondResult> => {
  if (!nessieSupportTeamId()) {
    throw new NessieSupportCardError('SUPPORT_UNAVAILABLE', 'Reporting to Nessie Support is not available here.')
  }
  const userId = input.actor.actor.actorId
  const reporter = await readReporter(deps, input.actor)
  const provenance = provenanceOf(request, input.userAgent)
  const delivered = await deps.prisma.$transaction(async (tx) => {
    const home = await ensureNessieSupportHomeInTransaction(tx, {
      organizationId: card.organizationId, teamId: request.teamId, userId,
    })
    const message = await tx.message.create({
      data: {
        threadId: home.threadId, userId, role: 'user', content: input.report,
        metadata: toInputJson({ authorship: PERSON_MESSAGE_AUTHORSHIP, nessieSupport: { cardId: card.id } }),
      },
      select: { id: true, content: true, role: true, userId: true, agentId: true },
    })
    const feedback = await tx.feedback.create({
      data: {
        organizationId: card.organizationId, userId, title: feedbackTitle(input.report), body: input.report,
        source: 'agent', teamId: request.teamId, cardId: card.id, supportChannelId: home.channelId,
        provenance: toInputJson(provenance),
      },
      select: { id: true },
    })
    const won = await claimOpenAgentCard(tx, card, {
      status: 'resolved', resolvedActionKey: NESSIE_SUPPORT_CARD_SEND, resolvedAt: new Date(),
      resolvedByUserId: userId,
      resolutionValues: toInputJson({ [NESSIE_SUPPORT_CARD_FIELD]: input.report }),
      supportReport: toInputJson({
        ...request, outcome: 'sent', feedbackId: feedback.id, supportChannelId: home.channelId,
      }),
    })
    // A lost race rolls the direct message and the feedback row back with it.
    if (!won) throw new NessieSupportCardError('CARD_NOT_OPEN', 'This card has already been answered.')
    await tx.thread.update({ where: { id: home.threadId }, data: { updatedAt: new Date() } })
    await enqueueNessieSupportRelayInTransaction(tx, 'nessie_support', { messageId: message.id, reporter, provenance })
    await emitAuditEvent(tx, {
      action: 'nessie_support.report_sent', actorContext: input.actor, outcome: 'success',
      resourceType: 'feedback', resourceId: feedback.id, metadata: { cardId: card.id },
    })
    return { home, message }
  })
  await publishCardUpdate(deps, card)
  await publishMessageNew(deps, {
    channel: {
      id: delivered.home.channelId, organizationId: card.organizationId,
      systemChannelType: 'nessie_support', visibility: 'private',
    },
    message: delivered.message,
    threadId: delivered.home.threadId,
  }).catch(() => undefined)
  return { cardId: card.id, status: 'sent' }
}

/**
 * Answer a report card's press, or null when the card is not a report card.
 * Runs after the shared validation (respondent, required text, secret
 * interception), so `report` is the person's checked, edited text.
 */
export const respondToNessieSupportCard = async (
  deps: Deps,
  input: {
    actionKey: string
    actor: AuthorizedActionContext
    card: LoadedAgentCard
    values: Record<string, unknown>
    userAgent?: string
  },
): Promise<AgentCardRespondResult | null> => {
  const request = nessieSupportRequestOf(input.card)
  if (!request) return null
  if (input.actionKey === NESSIE_SUPPORT_CARD_DECLINE) return decline(deps, input.card, request, input.actor)
  const report = input.values[NESSIE_SUPPORT_CARD_FIELD]
  if (input.actionKey !== NESSIE_SUPPORT_CARD_SEND || typeof report !== 'string' || !report.trim()) {
    throw new NessieSupportCardError('CARD_NOT_OPEN', 'This card can no longer be answered.')
  }
  return send(deps, input.card, request, { actor: input.actor, report: report.trim(), userAgent: input.userAgent })
}
