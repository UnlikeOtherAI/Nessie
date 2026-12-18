import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { normalizeAddress } from '@nessie/agent-mail'
import type { CommsContactEvidence, CommsContactJobOrigin } from '@nessie/schemas'

import { claimContactNameEmbeddingInTransaction, contactNameKey } from './comms-contact-names.js'
import { SmsE164 } from './sms-provider-request.js'

/**
 * Channel identities (contact-identities/identity-model.md §1-2). A key is a
 * fact the transport supplied; Nessie never derives one from message content.
 * Every stream capture path calls `resolveContactIdentity`.
 */

export type SenderFacts =
  | { provider: 'email'; from: string | null }
  | { provider: 'sms'; number: string }
  | { provider: 'whatsapp'; waId: string; profileName: string | null }
  | { provider: 'instagram'; igsid: string; username: string | null; profileName: string | null }
  | { provider: 'facebook'; psid: string; profileName: string | null }
  /** A website chat visitor: the id their browser keeps, and the name they gave, if any. */
  | { provider: 'web'; visitorId: string; name: string | null }
  /**
   * A person in another Nessie team writing to Nessie Support: their
   * UnlikeOtherAI subject, or their Nessie user where there is none, so one
   * person writing from two teams is one contact. Their email is the address
   * the support team reads for them; the key is not.
   */
  | { provider: 'nessie'; personKey: string; name: string | null; email: string | null }

type IdentityKey = {
  provider: 'email' | 'sms' | 'whatsapp' | 'instagram' | 'facebook' | 'web' | 'nessie'
  providerScope: string
  senderKey: string
  senderLabel: string | null
  handle: string | null
}

const trimmedOrNull = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

/**
 * The display-name part of a `"Name" <address>` value, with one pair of
 * surrounding quotes removed. A bare address carries no name. The migration's
 * backfill spells this same rule in SQL for the rows it created.
 */
export const emailSenderLabel = (from: string): string | null => {
  const trimmed = from.trim()
  if (!/<[^>]+>/.test(trimmed)) return null
  const display = trimmed.replace(/<[^>]*>/g, '').trim().replace(/^"([\s\S]*)"$/, '$1')
  return trimmedOrNull(display)
}

const identityKeyFor = (
  endpoint: { id: string; externalAccountId: string },
  facts: SenderFacts,
): IdentityKey | null => {
  if (facts.provider === 'email') {
    const senderKey = normalizeAddress(facts.from)
    if (!senderKey || !facts.from) return null
    return {
      provider: 'email', providerScope: '', senderKey,
      senderLabel: emailSenderLabel(facts.from), handle: null,
    }
  }
  if (facts.provider === 'sms') {
    const number = SmsE164.safeParse(facts.number.trim())
    if (!number.success) return null
    return {
      provider: 'sms', providerScope: '', senderKey: number.data,
      senderLabel: null, handle: null,
    }
  }
  if (facts.provider === 'whatsapp') {
    const digits = facts.waId.replace(/\D/g, '')
    if (!digits) return null
    return {
      provider: 'whatsapp', providerScope: '', senderKey: `+${digits}`,
      senderLabel: trimmedOrNull(facts.profileName), handle: null,
    }
  }
  if (facts.provider === 'web') {
    // Scoped to the widget's endpoint, not its key: rotating the key retires
    // old embeds, never the visitors who already wrote.
    const visitorId = facts.visitorId.trim()
    if (!visitorId) return null
    return {
      provider: 'web', providerScope: endpoint.id, senderKey: visitorId,
      senderLabel: trimmedOrNull(facts.name), handle: null,
    }
  }
  if (facts.provider === 'nessie') {
    const personKey = facts.personKey.trim()
    if (!personKey) return null
    return {
      provider: 'nessie', providerScope: endpoint.id, senderKey: personKey,
      senderLabel: trimmedOrNull(facts.name), handle: trimmedOrNull(facts.email)?.toLowerCase() ?? null,
    }
  }
  if (facts.provider === 'facebook') {
    const psid = facts.psid.trim()
    if (!psid) return null
    return {
      provider: 'facebook', providerScope: endpoint.externalAccountId, senderKey: psid,
      senderLabel: trimmedOrNull(facts.profileName), handle: null,
    }
  }
  const igsid = facts.igsid.trim()
  if (!igsid) return null
  const handle = trimmedOrNull(facts.username)?.toLowerCase() ?? null
  return {
    provider: 'instagram', providerScope: endpoint.externalAccountId, senderKey: igsid,
    senderLabel: trimmedOrNull(facts.profileName) ?? handle, handle,
  }
}

export type ResolvedContactIdentity = {
  id: string
  contactId: string
  created: boolean
  /** True when this sighting changed the identity's sender name. */
  relabelled: boolean
}

/**
 * Returns the identity, creating it and its contact on first sight; null when
 * the facts carry no key. Runs in the intake's transaction. The identity's own
 * advisory lock makes two endpoints of one team that hear from the same person
 * at once agree on one row.
 *
 * `names` carries what the sender-name projection needs when the caller has
 * it: its embedding model, and the origin of the sync that heard the name.
 * A new or changed name is claimed either way; the worker supplies its own
 * model when the claim names none.
 */
export const resolveContactIdentity = async (
  tx: Prisma.TransactionClient,
  endpoint: { id: string; organizationId: string; teamId: string; externalAccountId: string },
  facts: SenderFacts,
  seenAt: Date,
  names?: { embeddingModel?: string | null; origin?: CommsContactJobOrigin | undefined },
): Promise<ResolvedContactIdentity | null> => {
  const key = identityKeyFor(endpoint, facts)
  if (!key) return null
  const scope = {
    organizationId: endpoint.organizationId,
    teamId: endpoint.teamId,
    provider: key.provider,
    providerScope: key.providerScope,
    senderKey: key.senderKey,
  }
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${[
      'comms-identity', scope.organizationId, scope.teamId, scope.provider,
      scope.providerScope, scope.senderKey,
    ].join(':')}::text, 0))
  `)
  const claimName = async (identityId: string, label: string) => {
    await claimContactNameEmbeddingInTransaction(tx, {
      identityId, organizationId: scope.organizationId, teamId: scope.teamId,
      label, embeddingModel: names?.embeddingModel ?? null, origin: names?.origin,
    })
  }
  const existing = await tx.commsContactIdentity.findUnique({
    where: { organizationId_teamId_provider_providerScope_senderKey: scope },
  })
  if (existing) {
    // The newest sighting's name wins; an older thread imported later does
    // not overwrite it.
    const newer = seenAt >= existing.lastSeenAt
    const relabelled = newer && key.senderLabel !== null && key.senderLabel !== existing.senderLabel
    const nameKey = relabelled ? contactNameKey(key.senderLabel, key.senderKey) : existing.nameKey
    await tx.commsContactIdentity.update({
      where: { id: existing.id },
      data: {
        ...(newer ? { lastSeenAt: seenAt } : {}),
        ...(seenAt < existing.firstSeenAt ? { firstSeenAt: seenAt } : {}),
        // A new name is a new question for the judge.
        ...(relabelled ? { senderLabel: key.senderLabel, nameKey, judgedAt: null } : {}),
        ...(newer && key.handle && key.handle !== existing.handle ? { handle: key.handle } : {}),
      },
    })
    if (relabelled && nameKey && key.senderLabel) await claimName(existing.id, key.senderLabel)
    return { id: existing.id, contactId: existing.contactId, created: false, relabelled }
  }
  const nameKey = contactNameKey(key.senderLabel, key.senderKey)
  const contact = await tx.commsContact.create({
    data: { organizationId: scope.organizationId, teamId: scope.teamId },
    select: { id: true },
  })
  const identity = await tx.commsContactIdentity.create({
    data: {
      ...scope,
      contactId: contact.id,
      senderLabel: key.senderLabel,
      nameKey,
      handle: key.handle,
      firstSeenAt: seenAt,
      lastSeenAt: seenAt,
    },
    select: { id: true },
  })
  if (nameKey && key.senderLabel) await claimName(identity.id, key.senderLabel)
  return { id: identity.id, contactId: contact.id, created: true, relabelled: false }
}

// Suggestions (suggestions.md §3-4). A pair exists once, whichever side was
// evaluated first; the unique pair key is what makes that true.

export const mergeSuggestionPairKey = (teamId: string, a: string, b: string): string => {
  const [low, high] = a < b ? [a, b] : [b, a]
  return `merge:${teamId}:${low}:${high}`
}

export const linkSuggestionPairKey = (
  teamId: string, contactId: string, authorityId: string, providerRecordId: string,
): string => `link:${teamId}:${contactId}:${authorityId}:${providerRecordId}`

/** One evidence entry's identity: a fresh finding of the same fact replaces it. */
export const contactEvidenceKey = (evidence: CommsContactEvidence): string => {
  switch (evidence.kind) {
    case 'crm_phone':
    case 'crm_email':
      return [evidence.kind, evidence.identityId, evidence.authorityId, evidence.providerRecordId].join(':')
    case 'instagram_handle':
    case 'exact_name':
    case 'provider_link':
      return [evidence.kind, ...[...evidence.identityIds].sort()].join(':')
    case 'model_judgement':
      return `${evidence.kind}:${evidence.judgementId}`
    case 'agent':
      return `${evidence.kind}:${evidence.agentId}:${evidence.runId}`
  }
}

/** Union two evidence lists; an entry for the same fact takes the newer finding. */
export const mergeContactEvidence = (
  current: CommsContactEvidence[],
  found: CommsContactEvidence[],
): CommsContactEvidence[] => {
  const byKey = new Map(current.map((entry) => [contactEvidenceKey(entry), entry]))
  for (const entry of found) byKey.set(contactEvidenceKey(entry), entry)
  return [...byKey.values()]
}

export type ContactSuggestionInput =
  | {
    kind: 'merge'
    organizationId: string
    teamId: string
    contactId: string
    otherContactId: string
    evidence: CommsContactEvidence[]
  }
  | {
    kind: 'link'
    organizationId: string
    teamId: string
    contactId: string
    authorityId: string
    recordType: string
    providerRecordId: string
    evidence: CommsContactEvidence[]
  }

type Db = PrismaClient | Prisma.TransactionClient

const inTransaction = <T>(db: Db, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  '$transaction' in db ? db.$transaction(action) : action(db)

/**
 * Record evidence for a claim. On insert the row is `open`; on a hit the
 * evidence is replaced fact by fact and `last_evaluated_at` moves, and the
 * status never changes: a dismissed pair stays dismissed however often its
 * evidence recurs, and reopening it is a person's act alone.
 */
export const upsertContactSuggestion = (
  db: Db,
  input: ContactSuggestionInput,
): Promise<{ id: string; created: boolean } | null> => inTransaction(db, async (tx) => {
  if (input.evidence.length === 0) return null
  if (input.kind === 'merge' && input.contactId === input.otherContactId) return null
  const [contactId, otherContactId] = input.kind === 'merge'
    ? (input.contactId < input.otherContactId
      ? [input.contactId, input.otherContactId] : [input.otherContactId, input.contactId])
    : [input.contactId, null]
  const pairKey = input.kind === 'merge'
    ? mergeSuggestionPairKey(input.teamId, contactId, otherContactId!)
    : linkSuggestionPairKey(input.teamId, contactId, input.authorityId, input.providerRecordId)
  const inserted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    INSERT INTO comms_contact_suggestions (
      id, organization_id, team_id, kind, status, pair_key, contact_id, other_contact_id,
      authority_id, record_type, provider_record_id, evidence, first_seen_at, last_evaluated_at
    )
    VALUES (
      ${randomUUID()}::uuid, ${input.organizationId}::uuid, ${input.teamId}::uuid,
      ${input.kind}::"CommsContactSuggestionKind", 'open', ${pairKey},
      ${contactId}::uuid, ${otherContactId}::uuid,
      ${input.kind === 'link' ? input.authorityId : null}::uuid,
      ${input.kind === 'link' ? input.recordType : null},
      ${input.kind === 'link' ? input.providerRecordId : null},
      ${JSON.stringify(input.evidence)}::jsonb, now(), now()
    )
    ON CONFLICT (pair_key) DO NOTHING
    RETURNING id
  `)
  if (inserted[0]) return { id: inserted[0].id, created: true }
  const [current] = await tx.$queryRaw<Array<{ id: string; evidence: CommsContactEvidence[] }>>(Prisma.sql`
    SELECT id, evidence FROM comms_contact_suggestions WHERE pair_key = ${pairKey} FOR UPDATE
  `)
  if (!current) return null
  // Evidence and evaluation time only. The status is deliberately not written.
  await tx.commsContactSuggestion.update({
    where: { id: current.id },
    data: {
      evidence: mergeContactEvidence(current.evidence, input.evidence) as Prisma.InputJsonValue,
      lastEvaluatedAt: new Date(),
    },
  })
  return { id: current.id, created: false }
})

const sortedPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a])

/**
 * The local evidence one identity carries (suggestions.md §1): the same folded
 * name on another contact of its team, and for Instagram the same username
 * under another business account. Runs after the intake commits, and again
 * when an identity moves to a new contact.
 */
export const evaluateLocalContactEvidence = async (
  prisma: PrismaClient,
  identityId: string,
  options: { excludeContactIds?: string[] } = {},
): Promise<number> => {
  const identity = await prisma.commsContactIdentity.findUnique({
    where: { id: identityId },
    select: {
      id: true, organizationId: true, teamId: true, contactId: true, provider: true,
      providerScope: true, nameKey: true, handle: true,
      contact: { select: { mergedIntoId: true } },
    },
  })
  if (!identity || identity.contact.mergedIntoId) return 0
  const excluded = [identity.contactId, ...(options.excludeContactIds ?? [])]
  const others = {
    organizationId: identity.organizationId,
    teamId: identity.teamId,
    contactId: { notIn: excluded },
    contact: { mergedIntoId: null },
  }
  const findings: Array<{ otherContactId: string; evidence: CommsContactEvidence }> = []
  if (identity.nameKey) {
    const sameName = await prisma.commsContactIdentity.findMany({
      where: { ...others, nameKey: identity.nameKey },
      select: { id: true, contactId: true },
    })
    for (const row of sameName) {
      findings.push({
        otherContactId: row.contactId,
        evidence: { kind: 'exact_name', identityIds: sortedPair(identity.id, row.id) },
      })
    }
  }
  if (identity.provider === 'instagram' && identity.handle) {
    const sameHandle = await prisma.commsContactIdentity.findMany({
      where: {
        ...others, provider: 'instagram', handle: identity.handle,
        providerScope: { not: identity.providerScope },
      },
      select: { id: true, contactId: true },
    })
    for (const row of sameHandle) {
      findings.push({
        otherContactId: row.contactId,
        evidence: { kind: 'instagram_handle', identityIds: sortedPair(identity.id, row.id) },
      })
    }
  }
  for (const finding of findings) {
    await upsertContactSuggestion(prisma, {
      kind: 'merge',
      organizationId: identity.organizationId,
      teamId: identity.teamId,
      contactId: identity.contactId,
      otherContactId: finding.otherContactId,
      evidence: [finding.evidence],
    })
  }
  return findings.length
}

/** The local pass over one team, for the post-migrate backfill. */
export const evaluateLocalContactEvidenceForTeam = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string },
): Promise<number> => {
  const identities = await prisma.commsContactIdentity.findMany({
    where: {
      organizationId: input.organizationId,
      teamId: input.teamId,
      OR: [{ nameKey: { not: null } }, { provider: 'instagram', handle: { not: null } }],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let found = 0
  for (const identity of identities) found += await evaluateLocalContactEvidence(prisma, identity.id)
  return found
}
