import type { CommsCrmMessageSuggestion, PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { enqueueQueueJob } from '@nessie/db'
import {
  ClientProfileMappingSchema, ClientRecordReferenceSchema,
  COMMS_CRM_SUGGESTION_REVIEW_TOPIC, CommsCrmSuggestionSchema,
  type AuthorizedActionContext, type CommsCrmSuggestion,
} from '@nessie/schemas'

import { loadCommsConversationAccess } from './access.js'
import { loadVisibleCustomerAuthority } from './customer-authority-access.js'
import { createCrmRecordService } from './crm-records/service.js'
import { createCrmRelationService } from './crm-records/relations.js'
import { createCrmAuthorityAccess } from './crm-records/access.js'
import { viewerOrigin } from './contacts/suggestions.js'

export type SuggestionCrmService = ReturnType<typeof createCrmRecordService>
type SuggestionProfile = { relations: ReturnType<typeof createCrmRelationService>;
  access: ReturnType<typeof createCrmAuthorityAccess> }

export const suggestionConversation = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  conversationId: string) => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  const teamId = actor.tenant.teamId
  if (!access || !teamId || access.conversation.streams.some((link) =>
    link.stream.endpoint.teamId !== teamId)) return null
  return { access, teamId }
}

const view = (row: CommsCrmMessageSuggestion, canAct: boolean,
  actionReason: CommsCrmSuggestion['actionReason'], actorUserId: string): CommsCrmSuggestion => {
  const values = row.values && !Array.isArray(row.values) && typeof row.values === 'object'
    ? row.values as Record<string, unknown> : {}
  return CommsCrmSuggestionSchema.parse({
    id: row.id, messageId: row.messageId, kind: row.kind, displayName: row.displayName,
    companyName: row.companyName, businessRecordId: row.businessRecordId,
    sourceKind: row.sourceKind, sourceText: row.sourceText, values,
    status: row.status, canAct: canAct && row.status === 'open' && !row.continuation, actionReason,
    canCancel: row.status === 'open' && !row.providerRecordId && !row.continuation,
    canAlways: false, autoCreateEnabled: false, createdAutomatically: false,
    ...(canAct && row.continuation && row.confirmationMessage && row.decidedByUserId === actorUserId
      ? { confirmation: { message: row.confirmationMessage, continuation: row.continuation } } : {}),
  })
}

export const suggestionView = view

export const suggestionActionReason = (row: CommsCrmMessageSuggestion,
  configured: boolean, visible: boolean): CommsCrmSuggestion['actionReason'] => {
  if (row.status === 'unknown') return 'outcome_unknown'
  if (row.continuation) return 'confirmation_pending'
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
  profile: SuggestionProfile, authority: { id: string; provider: 'deepcrm' | 'hubspot';
    profileModel: unknown }, teamId: string) => {
  const identityId = message.stream?.identityId
  if (!identityId) return {}
  const assignments = await prisma.commsContactIdentityAssignment.findMany({ where: {
    identityId, revokedAt: null, kind: { in: ['person', 'business'] },
    provider: authority.provider, authorityId: authority.id,
  }, select: { kind: true, objectId: true, providerRecordId: true } })
  const person = assignments.find((row) => row.kind === 'person')
  const business = assignments.find((row) => row.kind === 'business')
  const read = async (row: typeof person, kind: 'contacts' | 'businesses') => row?.providerRecordId
    ? crm.get(actor, { provider: authority.provider, teamId, kind,
      objectId: row.objectId ?? undefined }, row.providerRecordId)
    : null
  const [personCard, businessCard] = await Promise.all([
    read(person, 'contacts'), read(business, 'businesses'),
  ])
  let company = businessCard?.record ?? null
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  if (!company && personCard && mapping.success) {
    const personObjectId = mapping.data.objects.person
    const affiliationObjectId = mapping.data.objects.affiliation
    const businessObjectId = mapping.data.objects.business
    const relationIds = mapping.data.relations.affiliation_person ?? []
    if (personObjectId && affiliationObjectId && businessObjectId && relationIds.length) {
      const catalog = await profile.access.catalog(actor, { provider: authority.provider, teamId })
      const businessIds = new Set<string>()
      const today = new Date().toISOString().slice(0, 10)
      for (const relationId of relationIds.slice(0, 4)) {
        const relation = catalog.relations.find((item) => item.id === relationId)
        if (!relation) continue
        const direction = relation.fromObjectId === personObjectId ? 'from' : 'to'
        const page = await profile.relations.list(actor, { provider: authority.provider, teamId },
          personObjectId, personCard.record.id, { relationId, direction, limit: 100 })
        if (page.nextCursor) continue // An incomplete affiliation page cannot establish one company.
        for (const related of page.records.filter((item) => item.objectId === affiliationObjectId)) {
          const affiliation = await crm.get(actor, { provider: authority.provider, teamId,
            kind: 'objects', objectId: affiliationObjectId }, related.recordId)
          const values = affiliation.record.values
          const linkedPerson = ClientRecordReferenceSchema.safeParse(values.person)
          const linkedBusiness = ClientRecordReferenceSchema.safeParse(values.business)
          if (!linkedPerson.success || linkedPerson.data.recordId !== personCard.record.id
            || !linkedBusiness.success || linkedBusiness.data.objectId !== businessObjectId) continue
          if (typeof values.end_date === 'string' && values.end_date < today) continue
          if (typeof values.start_date === 'string' && values.start_date > today) continue
          businessIds.add(linkedBusiness.data.recordId)
        }
      }
      if (businessIds.size === 1) company = (await crm.get(actor, { provider: authority.provider,
        teamId, kind: 'businesses', objectId: businessObjectId }, [...businessIds][0]!)).record
    }
  }
  return {
    ...(personCard ? { knownCard: { displayName: personCard.record.displayName,
      values: personCard.record.values, redactedKeys: personCard.record.redactedKeys } } : {}),
    companyName: company?.displayName ?? null,
    businessRecordId: company?.id ?? null,
  }
}

/** A signed user's read rescues message reviews that arrived without session provenance. */
export const enqueueConversationSuggestionReviews = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, crm: SuggestionCrmService,
  profile: SuggestionProfile, conversationId: string, teamId: string, force = false,
): Promise<'pending' | 'done' | 'deferred'> => {
  const pending = await prisma.commsMessage.findMany({ where: {
    conversationId, kind: { in: ['inbound', 'outbound'] },
    importedAt: null, providerDeletedAt: null,
    OR: [{ kind: 'inbound' }, { deliveryState: 'sent' }],
    AND: [{ OR: [{ crmReview: null }, { crmReview: { status: { not: 'done' } } },
      { crmReview: { status: 'done', contextReviewedAt: null },
        crmSuggestions: { some: { kind: 'person', sourceKind: 'message', companyName: null } } }] }],
  }, include: { stream: { select: { identityId: true } }, crmReview: true },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 100 })
  if (pending.length === 0) return 'done'
  const origin = viewerOrigin(actor)
  if (!origin) return 'deferred'
  const authority = await prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId } },
    select: { id: true, provider: true, profileModel: true },
  })
  let runnable = 0
  for (const message of pending) {
    if (message.crmReview?.status === 'unavailable' && !force) continue
    let card: Awaited<ReturnType<typeof reviewContext>> = {}
    if (authority) {
      try { card = await reviewContext(prisma, actor, crm, message, profile, authority, teamId) }
      catch { /* An unavailable CRM leaves this proposal in review, not a false "nothing new". */ }
    }
    const idempotencyKey = `comms-crm-suggestion-review:${message.id}:viewer:${origin.userId}:${
      force ? randomUUID() : Math.floor(Date.now() / 3_600_000)}`
    const inserted = await enqueueQueueJob(prisma, { topic: COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
      idempotencyKey,
      payload: { messageId: message.id, origin, contextProvided: true, ...card }, maxAttempts: 12 })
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
    return view(row, Boolean(authority) && !['needs_target', 'unsupported'].includes(reason ?? ''),
      reason, actor.actor.actorId)
  })
}
