import type { PrismaClient } from '@prisma/client'
import {
  backfillContactNames, evaluateLocalContactEvidenceForTeam, resolveContactIdentity,
  type SenderFacts,
} from '@nessie/team-admin'

import type { ContactServiceDeps } from './deps.js'

const STREAM_BATCH = 100

/**
 * Repair streams created before every transport captured contact identities.
 * Reads 100 rows at a time and writes each stream in its own transaction.
 * A later reconcile resumes from the still-null rows. Invalid transport keys
 * stay null; the cursor passes them so they cannot starve later streams.
 */
export const backfillCommsStreamIdentities = async (
  prisma: PrismaClient,
): Promise<{ linked: number; remaining: number; teams: Array<{ organizationId: string; teamId: string }> }> => {
  let afterId: string | undefined
  let linked = 0
  const teams = new Map<string, { organizationId: string; teamId: string }>()
  for (;;) {
    const rows = await prisma.commsStream.findMany({
      where: { identityId: null, endpoint: { grantRequired: false, provider: { in: [
        'email', 'sms', 'whatsapp', 'facebook', 'instagram',
      ] } }, ...(afterId ? { id: { gt: afterId } } : {}) },
      select: { id: true }, orderBy: { id: 'asc' },
      take: STREAM_BATCH,
    })
    if (rows.length === 0) break
    for (const row of rows) {
      await prisma.$transaction(async (tx) => {
        const initial = await tx.commsStream.findUnique({ where: { id: row.id },
          select: { endpointId: true, identityId: true } })
        if (!initial || initial.identityId) return
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${initial.endpointId}))`
        // A live intake can attach it while this transaction waits for the endpoint.
        const current = await tx.commsStream.findUnique({
          where: { id: row.id }, include: { endpoint: true },
        })
        if (!current || current.identityId || current.endpoint.grantRequired) return
        const endpoint = current.endpoint
        const key = current.customerAddress
        let facts: SenderFacts
        switch (endpoint.provider) {
          case 'email': facts = { provider: 'email', from: key }; break
          case 'sms': facts = { provider: 'sms', number: key }; break
          case 'whatsapp': facts = { provider: 'whatsapp', waId: key, profileName: null }; break
          case 'facebook': facts = { provider: 'facebook', psid: key,
            profileName: current.customerDisplayName }; break
          case 'instagram': facts = { provider: 'instagram', igsid: key, username: null,
            profileName: current.customerDisplayName }; break
          default: return
        }
        const newest = await tx.commsMessage.findFirst({ where: { streamId: row.id },
          orderBy: { occurredAt: 'desc' }, select: { occurredAt: true } })
        const identity = await resolveContactIdentity(tx, endpoint, facts,
          newest?.occurredAt ?? current.createdAt)
        if (!identity) return
        const changed = await tx.commsStream.updateMany({ where: { id: row.id, identityId: null },
          data: { identityId: identity.id } })
        linked += changed.count
        if (changed.count && (identity.created || identity.relabelled)) {
          teams.set(endpoint.teamId, { organizationId: endpoint.organizationId, teamId: endpoint.teamId })
        }
      })
    }
    afterId = rows.at(-1)?.id
    if (rows.length < STREAM_BATCH) break
  }
  const remaining = await prisma.commsStream.count({ where: { identityId: null,
    endpoint: { grantRequired: false, provider: { in: ['email', 'sms', 'whatsapp', 'facebook', 'instagram'] } },
  } })
  return { linked, remaining, teams: [...teams.values()] }
}

/**
 * The one-off pass after the contact-identities migration
 * (identity-model.md §6), run by the post-migrate reconcile: fold the
 * backfilled sender names, claim their projections, then evaluate each team
 * whose names were just folded — local evidence, and with a CRM reader
 * HubSpot's under the team token. A later reconcile folds nothing, so it
 * evaluates nothing again. The judge follows from the projections: on a
 * deployment that signs Ledger calls it waits for a viewer's read.
 */
export const reconcileCommsContacts = async (
  prisma: PrismaClient,
  crm: ContactServiceDeps | null,
): Promise<{ named: number; claimed: number; teams: number; linked: number; remaining: number }> => {
  const streams = await backfillCommsStreamIdentities(prisma)
  const names = await backfillContactNames(prisma, { embeddingModel: crm?.embeddingModel ?? null })
  const teams = new Map([...streams.teams, ...names.namedTeams].map((team) => [team.teamId, team]))
  const evaluateSuggestionsForTeam = crm
    ? (await import('./suggestions.js')).evaluateSuggestionsForTeam : null
  for (const team of teams.values()) {
    if (!crm || !evaluateSuggestionsForTeam) {
      await evaluateLocalContactEvidenceForTeam(prisma, team)
      continue
    }
    // HubSpot reads under the team's token; the owner only names the provider
    // resolution's principal, which a HubSpot read never uses.
    const owner = await prisma.organizationMember.findFirst({
      where: { organizationId: team.organizationId, role: 'owner', deactivatedAt: null },
      select: { userId: true },
    })
    await evaluateSuggestionsForTeam(crm, { ...team, actorUserId: owner?.userId ?? null })
  }
  return { named: names.named, claimed: names.claimed, teams: teams.size,
    linked: streams.linked, remaining: streams.remaining }
}
