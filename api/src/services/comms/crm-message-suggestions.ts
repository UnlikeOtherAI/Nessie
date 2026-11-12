import { Prisma, type CommsCrmAuthority, type CommsCrmMessageSuggestion,
  type PrismaClient } from '@prisma/client'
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
import { COMMS_SHARED_ENDPOINT, normaliseCrmEmail } from '@nessie/team-admin'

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
  actionReason: CommsCrmSuggestion['actionReason'], actorUserId: string,
  canManage = false, targetDisplayName: string | null = null): CommsCrmSuggestion => {
  const values = row.values && !Array.isArray(row.values) && typeof row.values === 'object'
    ? row.values as Record<string, unknown> : {}
  return CommsCrmSuggestionSchema.parse({
    id: row.id, messageId: row.messageId, kind: row.kind, displayName: row.displayName,
    companyName: row.companyName, businessRecordId: row.businessRecordId,
    targetKind: row.targetKind === 'person' || row.targetKind === 'business' ? row.targetKind : null,
    targetRecordId: row.targetRecordId, targetDisplayName,
    sourceKind: row.sourceKind, sourceText: row.sourceText, values,
    status: row.status, canAct: canAct && row.status === 'open' && !row.continuation, actionReason,
    canCancel: canManage && row.status === 'open' && !row.providerRecordId && !row.continuation,
    canAlways: false, autoCreateEnabled: false, createdAutomatically: false,
    ...(canAct && row.continuation && row.confirmationMessage && row.decidedByUserId === actorUserId
      ? { confirmation: { message: row.confirmationMessage, continuation: row.continuation } } : {}),
  })
}

export const suggestionView = view

type PinnedAuthority = Pick<CommsCrmAuthority, 'id' | 'provider' | 'connectionRef'
  | 'providerAccountId' | 'profileModel'>
export const suggestionAuthorityMatches = (row: CommsCrmMessageSuggestion,
  authority: PinnedAuthority | null): boolean => {
  if (!authority) return false
  return row.authorityId === authority.id && row.authorityProvider === authority.provider
    && row.authorityConnectionRef === authority.connectionRef
    && row.authorityProviderAccountId === authority.providerAccountId
}

export const suggestionActionReason = (row: CommsCrmMessageSuggestion,
  configured: PinnedAuthority | null, visible: boolean): CommsCrmSuggestion['actionReason'] => {
  if (row.status === 'unknown') return 'outcome_unknown'
  if (!configured) return 'crm_not_configured'
  if (!suggestionAuthorityMatches(row, configured)) return 'crm_changed'
  if (!visible) return 'no_access'
  if (row.continuation) return 'confirmation_pending'
  const mapping = ClientProfileMappingSchema.safeParse(configured.profileModel)
  if (row.kind === 'person' && row.businessRecordId
    && (!mapping.success || !mapping.data.objects.person || !mapping.data.objects.business
      || !mapping.data.objects.affiliation)) return 'unsupported'
  if (row.kind === 'contact_point' && (!row.targetRecordId || !row.targetKind)) return 'needs_target'
  if (row.kind === 'location') {
    const values = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
      ? row.values as Record<string, unknown> : {}
    if (!values.address || typeof values.address !== 'object') return 'unsupported'
    if (row.businessRecordId && (!mapping.success || !mapping.data.objects.address
      || !mapping.data.objects.business)) return 'unsupported'
  }
  if (row.sourceKind === 'cc' && row.displayName === row.sourceText) return 'needs_name'
  return null
}

export const personSuggestionEmail = (row: CommsCrmMessageSuggestion): string | null => {
  if (row.kind !== 'person') return null
  const values = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
    ? row.values as Record<string, unknown> : {}
  const proposed = normaliseCrmEmail(typeof values.email === 'string' ? values.email : null)
  if (!proposed || !row.sourceText) return null
  // The model may suggest fields, but only verbatim message or envelope
  // evidence may put an email on a new CRM person.
  return row.sourceKind === 'cc'
    ? normaliseCrmEmail(row.sourceText) === proposed ? proposed : null
    : row.sourceText.toLowerCase().includes(proposed) ? proposed : null
}

export const personSuggestionHasEmailValue = (row: CommsCrmMessageSuggestion): boolean =>
  row.kind === 'person' && row.values !== null && typeof row.values === 'object'
    && !Array.isArray(row.values) && typeof (row.values as Record<string, unknown>).email === 'string'

/** The row lock uses one normalized email across CC and message proposals. */
export const competingPersonEmail = async (store: Pick<PrismaClient, '$queryRaw'>,
  row: CommsCrmMessageSuggestion, email: string): Promise<boolean> => {
  const matches = await store.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM comms_crm_message_suggestions
    WHERE id <> ${row.id}::uuid AND organization_id = ${row.organizationId}::uuid
      AND team_id = ${row.teamId}::uuid AND authority_id = ${row.authorityId}::uuid
      AND kind = 'person' AND lower(btrim(values ->> 'email')) = ${email}
      AND (status = 'unknown'
        OR (status = 'created' AND decided_at >= now() - interval '5 minutes')
        OR (status = 'open' AND (continuation IS NOT NULL OR provider_record_id IS NOT NULL)))
    LIMIT 1`)
  return matches.length > 0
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
    ...(company ? { knownBusinessCard: { displayName: company.displayName,
      values: company.values, redactedKeys: company.redactedKeys } } : {}),
    companyName: company?.displayName ?? null,
    businessRecordId: company?.id ?? null,
  }
}

/** A signed user's read rescues message reviews that arrived without session provenance. */
export const enqueueConversationSuggestionReviews = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, crm: SuggestionCrmService,
  profile: SuggestionProfile, conversationId: string, teamId: string, force = false,
  onlyMessageId?: string,
): Promise<'pending' | 'done' | 'deferred'> => {
  const pending = await prisma.commsMessage.findMany({ where: {
    conversationId, ...(onlyMessageId ? { id: onlyMessageId } : {}),
    // An owner-only channel's messages (iMessage on a Mac) are never reviewed for CRM suggestions.
    stream: { endpoint: COMMS_SHARED_ENDPOINT },
    kind: { in: ['inbound', 'outbound'] },
    importedAt: null, providerDeletedAt: null,
    AND: [{ OR: [{ kind: 'inbound' }, { deliveryState: 'sent' }] },
      ...(force ? [] : [{ OR: [{ crmReview: null }, { crmReview: { status: { not: 'done' } } },
      { crmReview: { status: 'done', contextReviewedAt: null },
        crmSuggestions: { some: { kind: 'person', sourceKind: 'message', companyName: null } } }] }])],
  }, include: { stream: { select: { identityId: true } }, crmReview: true },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: onlyMessageId ? 1 : 100 })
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
      catch {
        await prisma.commsCrmMessageReview.upsert({ where: { messageId: message.id },
          create: { messageId: message.id, status: 'unavailable',
            lastError: 'crm_context_unavailable', reviewGeneration: randomUUID() },
          update: { status: 'unavailable', lastError: 'crm_context_unavailable',
            reviewGeneration: randomUUID() } })
        continue
      }
    }
    if (!force && message.crmReview?.status === 'pending' && message.crmReview.reviewGeneration) {
      const job = await prisma.queueJob.findUnique({ where: {
        idempotencyKey: `comms-crm-suggestion-review:${message.id}:viewer:${
          message.crmReview.reviewGeneration}` }, select: { status: true } })
      if (job?.status === 'pending' || job?.status === 'processing') runnable += 1
      // Exhausted work needs an explicit Retry, never a fresh job each poll.
      if (job) continue
    }
    const reviewGeneration = randomUUID()
    const idempotencyKey = `comms-crm-suggestion-review:${message.id}:viewer:${reviewGeneration}`
    await prisma.$transaction(async (tx) => {
      await tx.commsCrmMessageReview.upsert({ where: { messageId: message.id },
        create: { messageId: message.id, status: 'pending', reviewGeneration },
        update: { status: 'pending', reviewGeneration, lastError: null } })
      await enqueueQueueJob(tx, { topic: COMMS_CRM_SUGGESTION_REVIEW_TOPIC, idempotencyKey,
        payload: { messageId: message.id, origin, contextProvided: true,
          reviewGeneration, force, ...card }, maxAttempts: 12 })
    })
    runnable += 1
  }
  return runnable ? 'pending' : 'deferred'
}

export const listConversationSuggestions = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  crm: SuggestionCrmService, conversationId: string, teamId: string,
) => {
  const [rows, configuredAuthority, authority, scope] = await Promise.all([
    prisma.commsCrmMessageSuggestion.findMany({ where: { organizationId: actor.tenant.organizationId,
      teamId, conversationId, supersededAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 300 }),
    prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
      organizationId: actor.tenant.organizationId, teamId } },
    select: { id: true, provider: true, connectionRef: true,
      providerAccountId: true, profileModel: true } }),
    loadVisibleCustomerAuthority(prisma, actor, teamId),
    suggestionConversation(prisma, actor, conversationId),
  ])
  const canManage = Boolean(scope?.access.permissions.canManage)
  let linkedAddressWritable: boolean | null = null
  if (canManage && authority && configuredAuthority && rows.some((row) =>
    row.status === 'open' && row.kind === 'location' && row.businessRecordId
    && suggestionAuthorityMatches(row, configuredAuthority))) {
    const mapping = ClientProfileMappingSchema.safeParse(configuredAuthority.profileModel)
    const addressObjectId = mapping.success ? mapping.data.objects.address : null
    if (addressObjectId) {
      try {
        const addressSchema = await crm.schema(actor, { provider: configuredAuthority.provider,
          teamId, kind: 'objects', objectId: addressObjectId })
        linkedAddressWritable = addressSchema.objectId === addressObjectId
          && addressSchema.fields.some((field) => field.type === 'location' && !field.readOnly)
          && addressSchema.fields.some((field) => field.key === 'entity'
            && field.type === 'reference' && !field.readOnly)
      } catch { /* A transient provider error must not masquerade as an unsupported schema. */ }
    }
  }
  const presented = await Promise.all(rows.map(async (row) => {
    let ccReason: CommsCrmSuggestion['actionReason'] = null
    if (row.status === 'open' && row.kind === 'person' && canManage && authority
      && configuredAuthority && suggestionAuthorityMatches(row, configuredAuthority)) {
      const email = personSuggestionEmail(row)
      try {
        if (email) {
          const matches = await crm.findExactEmail(actor, { provider: configuredAuthority.provider,
            teamId, kind: 'contacts' }, email)
          if (matches.length) return null // The selected CRM already knows this exact email.
          if (await competingPersonEmail(prisma, row, email)) ccReason = 'identity_in_progress'
        } else if (row.sourceKind === 'cc' || personSuggestionHasEmailValue(row)) {
          ccReason = 'identity_lookup_unavailable'
        }
      } catch { ccReason = 'identity_lookup_unavailable' }
    }
    const reason = ccReason ?? (row.kind === 'location' && row.businessRecordId && linkedAddressWritable === false
      ? 'unsupported' : suggestionActionReason(row, configuredAuthority, Boolean(authority) && canManage)
    )
    let targetDisplayName: string | null = null
    if (row.kind === 'contact_point' && row.targetRecordId
      && (row.targetKind === 'person' || row.targetKind === 'business')
      && configuredAuthority && suggestionAuthorityMatches(row, configuredAuthority)) {
      const mapping = ClientProfileMappingSchema.safeParse(configuredAuthority.profileModel)
      const targetKind = row.targetKind === 'person' ? 'contacts' : 'businesses'
      const objectId = mapping.success ? row.targetKind === 'person'
        ? mapping.data.objects.person : mapping.data.objects.business : null
      if (objectId) {
        try {
          const target = await crm.get(actor, { provider: configuredAuthority.provider,
            teamId, kind: targetKind, objectId }, row.targetRecordId)
          targetDisplayName = target.record.displayName
        } catch { /* The provider remains authoritative; never invent a target label. */ }
      }
    }
    return view(row, canManage && Boolean(authority) && !['needs_target', 'unsupported',
      'crm_changed', 'identity_lookup_unavailable', 'identity_in_progress']
      .includes(reason ?? ''),
      reason, actor.actor.actorId, canManage, targetDisplayName)
  }))
  return presented.filter((item): item is CommsCrmSuggestion => item !== null)
}
