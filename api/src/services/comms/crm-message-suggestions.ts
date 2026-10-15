import type { CommsCrmMessageSuggestion, PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_CRM_SUGGESTION_REVIEW_TOPIC, CommsCrmSuggestionSchema,
  type AuthorizedActionContext, type CommsCrmSuggestion,
} from '@nessie/schemas'

import { loadCommsConversationAccess } from './access.js'
import { loadVisibleCustomerAuthority } from './customer-authority-access.js'
import { createCrmRecordService } from './crm-records/service.js'
import { viewerOrigin } from './contacts/suggestions.js'

export type SuggestionCrmService = ReturnType<typeof createCrmRecordService>

export const suggestionConversation = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  conversationId: string) => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  const teamId = actor.tenant.teamId
  if (!access || !teamId || access.conversation.streams.some((link) =>
    link.stream.endpoint.teamId !== teamId)) return null
  return { access, teamId }
}

const view = (row: CommsCrmMessageSuggestion, canAct: boolean,
  actionReason: CommsCrmSuggestion['actionReason']): CommsCrmSuggestion => {
  const values = row.values && !Array.isArray(row.values) && typeof row.values === 'object'
    ? row.values as Record<string, unknown> : {}
  return CommsCrmSuggestionSchema.parse({
    id: row.id, messageId: row.messageId, kind: row.kind, displayName: row.displayName,
    companyName: row.companyName, businessRecordId: row.businessRecordId,
    sourceKind: row.sourceKind, sourceText: row.sourceText, values,
    status: row.status, canAct: canAct && row.status === 'open', actionReason,
    canCancel: row.status === 'open',
    canAlways: false, autoCreateEnabled: false, createdAutomatically: false,
  })
}

export const suggestionView = view

export const suggestionActionReason = (row: CommsCrmMessageSuggestion,
  configured: boolean, visible: boolean): CommsCrmSuggestion['actionReason'] => {
  if (row.status === 'unknown') return 'outcome_unknown'
  if (!configured) return 'crm_not_configured'
  if (!visible) return 'no_access'
  if (row.kind === 'contact_point' && !row.targetRecordId) return 'needs_target'
  if (row.kind === 'location') {
    const values = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
      ? row.values as Record<string, unknown> : {}
    if (!values.address || typeof values.address !== 'object') return 'unsupported'
  }
  if (row.sourceKind === 'cc' && row.displayName === row.sourceText) return 'needs_name'
  return null
}

/** One current CRM card per sender, read as the viewer. No CRM copy is stored. */
const reviewContext = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  crm: SuggestionCrmService, message: { stream: { identityId: string | null } | null },
  provider: 'deepcrm' | 'hubspot', teamId: string) => {
  const identityId = message.stream?.identityId
  if (!identityId) return {}
  const assignments = await prisma.commsContactIdentityAssignment.findMany({ where: {
    identityId, revokedAt: null, kind: { in: ['person', 'business'] }, provider,
  }, select: { kind: true, objectId: true, providerRecordId: true } })
  const person = assignments.find((row) => row.kind === 'person')
  const business = assignments.find((row) => row.kind === 'business')
  const read = async (row: typeof person, kind: 'contacts' | 'businesses') => row?.providerRecordId
    ? crm.get(actor, { provider, teamId, kind, objectId: row.objectId ?? undefined }, row.providerRecordId)
    : null
  const [personCard, businessCard] = await Promise.all([
    read(person, 'contacts'), read(business, 'businesses'),
  ])
  return {
    ...(personCard ? { knownCard: { displayName: personCard.record.displayName,
      values: personCard.record.values, redactedKeys: personCard.record.redactedKeys } } : {}),
    companyName: businessCard?.record.displayName ?? null,
    businessRecordId: businessCard?.record.id ?? null,
  }
}

/** A signed user's read rescues message reviews that arrived without session provenance. */
export const enqueueConversationSuggestionReviews = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, crm: SuggestionCrmService,
  conversationId: string, teamId: string, force = false,
): Promise<'pending' | 'done' | 'deferred'> => {
  const pending = await prisma.commsMessage.findMany({ where: {
    conversationId, kind: 'inbound', importedAt: null, providerDeletedAt: null,
    OR: [{ crmReview: null }, { crmReview: { status: { not: 'done' } } },
      { crmSuggestions: { some: { kind: 'person', sourceKind: 'message', companyName: null } } }],
  }, include: { stream: { select: { identityId: true } }, crmReview: true },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 100 })
  if (pending.length === 0) return 'done'
  const origin = viewerOrigin(actor)
  if (!origin) return 'deferred'
  const authority = await prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId } },
    select: { provider: true },
  })
  let runnable = 0
  for (const message of pending) {
    if (message.crmReview?.status === 'unavailable' && !force) continue
    let card: Awaited<ReturnType<typeof reviewContext>> = {}
    if (authority) {
      try { card = await reviewContext(prisma, actor, crm, message, authority.provider, teamId) }
      catch { /* An unavailable CRM leaves this proposal in review, not a false "nothing new". */ }
    }
    const idempotencyKey = `comms-crm-suggestion-review:${message.id}:viewer:${origin.userId}:${
      force ? randomUUID() : Math.floor(Date.now() / 3_600_000)}`
    const inserted = await enqueueQueueJob(prisma, { topic: COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
      idempotencyKey,
      payload: { messageId: message.id, origin, ...card }, maxAttempts: 12 })
    if (inserted) runnable += 1
    else {
      const job = await prisma.queueJob.findUnique({ where: { idempotencyKey }, select: { status: true } })
      if (job && ['pending', 'processing'].includes(job.status)) runnable += 1
    }
  }
  return runnable ? 'pending' : 'deferred'
}

export const listConversationSuggestions = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  conversationId: string, teamId: string,
) => {
  const [rows, configuredAuthority, authority] = await Promise.all([
    prisma.commsCrmMessageSuggestion.findMany({ where: { organizationId: actor.tenant.organizationId,
      teamId, conversationId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 300 }),
    prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
      organizationId: actor.tenant.organizationId, teamId } }, select: { provider: true } }),
    loadVisibleCustomerAuthority(prisma, actor, teamId),
  ])
  return rows.map((row) => {
    const reason = suggestionActionReason(row, Boolean(configuredAuthority), Boolean(authority))
    return view(row, Boolean(authority) && !['needs_target', 'unsupported'].includes(reason ?? ''), reason)
  })
}
