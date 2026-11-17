import type { Prisma } from '@prisma/client'
import { DEFAULT_TEAM_INTERFACE, parseTeamInterface, type TeamInterface } from '@nessie/schemas'
import { writeTeamInterface } from '@nessie/team-admin'

/**
 * The interface a person asked for when they created a UOA organisation in
 * the product (`POST /api/teams/organizations` with `interface`), read back
 * where the organisation's one team is first materialized, so the local team
 * is born a family inside the same transaction that creates it
 * (docs/plans/2026-11-17-family-teams/build.md, "As built" → address and creation).
 *
 * The record is the provisioning ledger the creation already writes: its
 * audit row (`provisionOnce`, `uoa-org-roster.ts`). Nothing a client sends to
 * the switch decides it, so nobody can turn a team into a family by asking.
 * Only the person who created the organisation reads their own record, which
 * is also what keeps the lookup on an index: the audit row is filed under
 * the organisation the creator was standing in, one of their own.
 */
export const ORGANIZATION_CREATED_ACTION = 'organization.external_created'

type LedgerReader = Pick<Prisma.TransactionClient, 'auditLog' | 'organizationMember' | 'user'>

export const readProvisionedTeamInterface = async (
  tx: LedgerReader,
  input: { externalOrgId: string; externalTeamId: string; uoaSub: string },
): Promise<{ teamInterface: TeamInterface; creatorUserId: string | null }> => {
  const nothing = { teamInterface: DEFAULT_TEAM_INTERFACE, creatorUserId: null }
  const creator = await tx.user.findUnique({ where: { uoaSub: input.uoaSub }, select: { id: true } })
  if (!creator) return nothing
  const memberships = await tx.organizationMember.findMany({
    where: { userId: creator.id },
    select: { organizationId: true },
  })
  if (memberships.length === 0) return nothing
  const row = await tx.auditLog.findFirst({
    where: {
      organizationId: { in: memberships.map((membership) => membership.organizationId) },
      resourceType: 'organization',
      resourceId: input.externalOrgId,
      action: ORGANIZATION_CREATED_ACTION,
      actorId: creator.id,
      outcome: 'success',
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  })
  const metadata = row?.metadata as Record<string, unknown> | null | undefined
  if (!metadata || metadata.externalTeamId !== input.externalTeamId) return nothing
  return { teamInterface: parseTeamInterface(metadata.teamInterface), creatorUserId: creator.id }
}

/** Store the interface the creation asked for on a team that was just materialized. */
export const applyProvisionedTeamInterface = async (
  tx: LedgerReader & Parameters<typeof writeTeamInterface>[0],
  input: { teamId: string; externalOrgId: string | null; externalTeamId: string; uoaSub: string | undefined },
): Promise<void> => {
  if (!input.externalOrgId || !input.uoaSub) return
  const provisioned = await readProvisionedTeamInterface(tx, {
    externalOrgId: input.externalOrgId, externalTeamId: input.externalTeamId, uoaSub: input.uoaSub,
  })
  // A work team needs no row: no row means `work`.
  if (provisioned.teamInterface === DEFAULT_TEAM_INTERFACE || !provisioned.creatorUserId) return
  await writeTeamInterface(tx, {
    teamId: input.teamId,
    interface: provisioned.teamInterface,
    updatedByUserId: provisioned.creatorUserId,
  })
}
