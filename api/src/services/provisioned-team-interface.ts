import type { Prisma } from '@prisma/client'
import { DEFAULT_TEAM_INTERFACE, parseTeamInterface, type TeamInterface } from '@nessie/schemas'
import { applyTeamInterface } from '@nessie/team-admin'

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
/** A further team made inside an organisation (`POST /api/teams/teams`), with the interface of its creator's app. */
export const TEAM_CREATED_ACTION = 'team.external_created'
/** The creations whose ledger rows name the interface their team is born with. */
export const TEAM_CREATION_ACTIONS = [ORGANIZATION_CREATED_ACTION, TEAM_CREATED_ACTION]

type LedgerReader = Pick<Prisma.TransactionClient, 'auditLog' | 'organizationMember' | 'user'>

export type ProvisionedTeamInterface = {
  teamInterface: TeamInterface
  creatorUserId: string | null
  /** The name the creator gave it and the language they created it in, for its starting set. */
  name: string | null
  language: string | null
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

export const readProvisionedTeamInterface = async (
  tx: LedgerReader,
  input: { externalOrgId: string; externalTeamId: string; uoaSub: string },
): Promise<ProvisionedTeamInterface> => {
  const nothing = { teamInterface: DEFAULT_TEAM_INTERFACE, creatorUserId: null, name: null, language: null }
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
      resourceType: { in: ['organization', 'team'] },
      resourceId: input.externalOrgId,
      action: { in: TEAM_CREATION_ACTIONS },
      actorId: creator.id,
      outcome: 'success',
      // An organisation's ledger can name several teams its creator made.
      metadata: { path: ['externalTeamId'], equals: input.externalTeamId },
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  })
  const metadata = row?.metadata as Record<string, unknown> | null | undefined
  if (!metadata || metadata.externalTeamId !== input.externalTeamId) return nothing
  return {
    teamInterface: parseTeamInterface(metadata.teamInterface),
    creatorUserId: creator.id,
    name: text(metadata.name),
    language: text(metadata.language),
  }
}

/**
 * Store the interface the creation asked for on a team that was just
 * materialized, with that interface's starting set (`applyTeamInterface`), in
 * the transaction that creates the team.
 */
export const applyProvisionedTeamInterface = async (
  tx: Prisma.TransactionClient,
  input: { teamId: string; externalOrgId: string | null; externalTeamId: string; uoaSub: string | undefined },
): Promise<void> => {
  if (!input.externalOrgId || !input.uoaSub) return
  const provisioned = await readProvisionedTeamInterface(tx, {
    externalOrgId: input.externalOrgId, externalTeamId: input.externalTeamId, uoaSub: input.uoaSub,
  })
  // A work team needs no row: no row means `work`.
  if (provisioned.teamInterface === DEFAULT_TEAM_INTERFACE || !provisioned.creatorUserId) return
  await applyTeamInterface(tx, {
    teamId: input.teamId,
    teamInterface: provisioned.teamInterface,
    updatedByUserId: provisioned.creatorUserId,
    familyName: provisioned.name,
    language: provisioned.language,
  })
}
