import type { CommsContactIdentity, CommsCrmAuthority, Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_CONTACT_JUDGE_TOPIC,
  commsContactJudgeJobKey,
  type AuthorizedActionContext,
  type CommsContactEvidence,
  type CommsContactJobOrigin,
  type CommsCustomerSummary,
} from '@nessie/schemas'
import {
  claimContactNameEmbeddingInTransaction,
  contactNameContentHash,
  evaluateLocalContactEvidence,
  upsertContactSuggestion,
} from '@nessie/team-admin'

import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { CustomerProviderError, type CustomerProvider } from '../customer-provider.js'
import type { CustomerViewer } from '../customer-provider-resolution.js'
import type { ContactServiceDeps } from './deps.js'
import { contactCrmProvider, contactViewer } from './record-reader.js'

/**
 * When contact evidence is evaluated (contact-identities/suggestions.md §2).
 * CRM reads run under a principal: HubSpot's is the team's token, DeepCRM's is
 * the viewing person's own connection. Every evaluation is bounded — one
 * lookup per identity, ten results, the provider's timeout — and a CRM
 * failure ends it silently: suggestions are a convenience, and an outage must
 * not surface as an error on an unrelated screen.
 */

type EvaluatedIdentity = Pick<
  CommsContactIdentity, 'id' | 'contactId' | 'organizationId' | 'teamId' | 'provider' | 'senderKey'
>

/** The team's CRM authority, when it has one. */
const teamAuthority = (prisma: PrismaClient, organizationId: string, teamId: string) =>
  prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: { organizationId, teamId } } })

/**
 * One identity's CRM evidence: records whose email or phone equals its key.
 * A record some other contact of the team is linked to makes a merge claim
 * with that contact; a record no contact is linked to makes a link claim, so
 * one fact never produces both.
 */
const evaluateCrmEvidence = async (
  prisma: PrismaClient,
  provider: CustomerProvider,
  authority: CommsCrmAuthority,
  identity: EvaluatedIdentity,
): Promise<void> => {
  const lookup = identity.provider === 'email' ? { email: identity.senderKey }
    : identity.provider === 'whatsapp' ? { phone: identity.senderKey } : null
  if (!lookup) return
  const records = await provider.findByIdentity(lookup)
  for (const record of records) {
    const evidence: CommsContactEvidence = {
      kind: identity.provider === 'email' ? 'crm_email' : 'crm_phone',
      identityId: identity.id,
      authorityId: authority.id,
      providerRecordId: record.key.recordId,
    }
    const linked = await prisma.commsContactRecordLink.findFirst({
      where: {
        authorityId: authority.id, providerRecordId: record.key.recordId, revokedAt: null,
        contact: { teamId: identity.teamId, mergedIntoId: null },
      },
      select: { contactId: true },
    })
    if (linked) {
      if (linked.contactId === identity.contactId) continue
      await upsertContactSuggestion(prisma, {
        kind: 'merge', organizationId: identity.organizationId, teamId: identity.teamId,
        contactId: identity.contactId, otherContactId: linked.contactId, evidence: [evidence],
      })
      continue
    }
    // A contact is one record per authority; a contact already linked here
    // is not offered a second record.
    const own = await prisma.commsContactRecordLink.findFirst({
      where: { contactId: identity.contactId, authorityId: authority.id, revokedAt: null },
      select: { id: true },
    })
    if (own) continue
    await upsertContactSuggestion(prisma, {
      kind: 'link', organizationId: identity.organizationId, teamId: identity.teamId,
      contactId: identity.contactId, authorityId: authority.id,
      recordType: authority.objectType ?? 'contacts', providerRecordId: record.key.recordId,
      evidence: [evidence],
    })
  }
}

const evaluateIdentitiesUnder = async (
  prisma: PrismaClient,
  provider: CustomerProvider,
  authority: CommsCrmAuthority,
  identities: EvaluatedIdentity[],
): Promise<void> => {
  try {
    for (const identity of identities) await evaluateCrmEvidence(prisma, provider, authority, identity)
  } catch (error) {
    if (!(error instanceof CustomerProviderError)) throw error
  }
}

/** The viewer's origin for a job a read caused, when their session carries one. */
export const viewerOrigin = (actor: AuthorizedActionContext): CommsContactJobOrigin | undefined =>
  actor.actor.actorType === 'user' && actor.actionContext.uoaIdentity
    ? { userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity } : undefined

/**
 * The judge for this contact's identities that have not had their shortlist
 * walked, under the viewer's origin. A name whose projection a signing
 * deployment skipped for want of an origin, or that failed, is claimed again
 * with the viewer's; the embed job then enqueues the judge itself.
 */
export const enqueueContactJudgeForViewer = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contactId: string,
): Promise<void> => {
  const origin = viewerOrigin(actor)
  const identities = await deps.prisma.commsContactIdentity.findMany({
    where: { contactId, judgedAt: null, nameKey: { not: null }, senderLabel: { not: null } },
    select: {
      id: true, organizationId: true, teamId: true, senderLabel: true,
      nameEmbedding: { select: { status: true, contentHash: true } },
    },
  })
  for (const identity of identities) {
    const label = identity.senderLabel!
    const contentHash = contactNameContentHash(label)
    if (identity.nameEmbedding?.status === 'indexed' && identity.nameEmbedding.contentHash === contentHash) {
      await enqueueQueueJob(deps.prisma, {
        topic: COMMS_CONTACT_JUDGE_TOPIC,
        idempotencyKey: commsContactJudgeJobKey({ identityId: identity.id, contentHash, originUserId: origin?.userId }),
        payload: {
          organizationId: identity.organizationId, teamId: identity.teamId, identityId: identity.id,
          ...(origin ? { origin } : {}),
        },
      })
      continue
    }
    await deps.prisma.$transaction((tx: Prisma.TransactionClient) => claimContactNameEmbeddingInTransaction(tx, {
      identityId: identity.id, organizationId: identity.organizationId, teamId: identity.teamId,
      label, embeddingModel: deps.embeddingModel, origin, reclaim: true,
    }))
  }
}

/**
 * A person opened a contact or a conversation's customer panel: its CRM
 * evidence under that person (DeepCRM and HubSpot alike), then the judge.
 * Once a minute per contact and viewer.
 */
export const evaluateSuggestionsForContact = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contact: { id: string; organizationId: string; teamId: string },
): Promise<void> => {
  if (!deps.shouldEvaluate(contact.id, actor.actor.actorId)) return
  const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor))
    .find((row) => row.teamId === contact.teamId)
  if (authority) {
    const identities = await deps.prisma.commsContactIdentity.findMany({
      where: { contactId: contact.id, provider: { in: ['email', 'whatsapp'] } },
    })
    try {
      const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
      await evaluateIdentitiesUnder(deps.prisma, provider, authority, identities)
    } catch (error) {
      if (!(error instanceof CustomerProviderError)) throw error
    }
  }
  await enqueueContactJudgeForViewer(deps, actor, contact.id)
}

/**
 * New identities a person's sync created: HubSpot evidence under the team's
 * token, at ingestion. DeepCRM has no background principal and waits for a
 * viewer's read (overview.md, "Providers' evaluation asymmetry").
 */
export const evaluateSuggestionsForNewIdentities = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  identityIds: string[],
): Promise<void> => {
  if (identityIds.length === 0) return
  const identities = await deps.prisma.commsContactIdentity.findMany({
    where: { id: { in: identityIds }, provider: { in: ['email', 'whatsapp'] } },
  })
  const byTeam = new Map<string, EvaluatedIdentity[]>()
  for (const identity of identities) {
    byTeam.set(identity.teamId, [...(byTeam.get(identity.teamId) ?? []), identity])
  }
  for (const group of byTeam.values()) {
    const first = group[0]!
    const authority = await teamAuthority(deps.prisma, first.organizationId, first.teamId)
    if (authority?.provider !== 'hubspot') continue
    try {
      const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
      await evaluateIdentitiesUnder(deps.prisma, provider, authority, group)
    } catch (error) {
      if (!(error instanceof CustomerProviderError)) throw error
    }
  }
}

/**
 * A record link was created or changed: the record's own emails and phones
 * against every other contact's identities in the team. A link claim other
 * contacts had on this record becomes a merge claim with the linked contact,
 * since one fact never makes both.
 */
export const evaluateSuggestionsForRecord = async (
  prisma: PrismaClient,
  input: {
    authority: CommsCrmAuthority
    record: CommsCustomerSummary
    contact: { id: string; organizationId: string; teamId: string }
  },
): Promise<void> => {
  const { authority, record, contact } = input
  const providerRecordId = record.key.recordId
  const keys = [
    ...(record.emails.length ? [{ provider: 'email' as const, senderKey: { in: record.emails } }] : []),
    ...(record.phones.length ? [{ provider: 'whatsapp' as const, senderKey: { in: record.phones } }] : []),
  ]
  const matches = keys.length === 0 ? [] : await prisma.commsContactIdentity.findMany({
    where: {
      organizationId: contact.organizationId,
      teamId: contact.teamId,
      contactId: { not: contact.id },
      contact: { mergedIntoId: null },
      OR: keys,
    },
    select: { id: true, contactId: true, provider: true },
  })
  for (const match of matches) {
    await upsertContactSuggestion(prisma, {
      kind: 'merge', organizationId: contact.organizationId, teamId: contact.teamId,
      contactId: contact.id, otherContactId: match.contactId,
      evidence: [{
        kind: match.provider === 'email' ? 'crm_email' : 'crm_phone',
        identityId: match.id, authorityId: authority.id, providerRecordId,
      }],
    })
  }
  const claims = await prisma.commsContactSuggestion.findMany({
    where: {
      kind: 'link', status: 'open', authorityId: authority.id, providerRecordId,
      contactId: { not: contact.id }, teamId: contact.teamId,
    },
  })
  for (const claim of claims) {
    await upsertContactSuggestion(prisma, {
      kind: 'merge', organizationId: contact.organizationId, teamId: contact.teamId,
      contactId: contact.id, otherContactId: claim.contactId,
      evidence: claim.evidence as CommsContactEvidence[],
    })
    await prisma.commsContactSuggestion.updateMany({
      where: { id: claim.id, status: 'open' },
      data: { status: 'stale', resolution: 'stale', resolvedAt: new Date() },
    })
  }
}

/**
 * The post-migrate pass over one team (identity-model.md §6): local evidence
 * for every identity, then HubSpot's under the team token. The judge follows
 * from the name projections the backfill claimed.
 */
export const evaluateSuggestionsForTeam = async (
  deps: ContactServiceDeps,
  input: { organizationId: string; teamId: string; actorUserId: string | null },
): Promise<void> => {
  const identities = await deps.prisma.commsContactIdentity.findMany({
    where: { organizationId: input.organizationId, teamId: input.teamId },
    orderBy: { id: 'asc' },
  })
  for (const identity of identities) await evaluateLocalContactEvidence(deps.prisma, identity.id)
  const authority = await teamAuthority(deps.prisma, input.organizationId, input.teamId)
  if (authority?.provider !== 'hubspot' || !input.actorUserId) return
  // HubSpot reads under the team's token; the viewer only names the principal
  // the provider resolution records, and carries no sign-in.
  const viewer: CustomerViewer = {
    userId: input.actorUserId, uoaIdentity: undefined, requestId: 'reconcile:comms-contacts',
  }
  try {
    const provider = await contactCrmProvider(deps, authority, viewer)
    await evaluateIdentitiesUnder(deps.prisma, provider, authority,
      identities.filter((identity) => identity.provider !== 'instagram'))
  } catch (error) {
    if (!(error instanceof CustomerProviderError)) throw error
  }
}
