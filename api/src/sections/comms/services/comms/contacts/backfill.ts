import type { PrismaClient } from '@prisma/client'
import { backfillContactNames, evaluateLocalContactEvidenceForTeam } from '@nessie/team-admin'

import type { ContactServiceDeps } from './deps.js'
import { evaluateSuggestionsForTeam } from './suggestions.js'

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
): Promise<{ named: number; claimed: number; teams: number }> => {
  const names = await backfillContactNames(prisma, { embeddingModel: crm?.embeddingModel ?? null })
  for (const team of names.namedTeams) {
    if (!crm) {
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
  return { named: names.named, claimed: names.claimed, teams: names.namedTeams.length }
}
