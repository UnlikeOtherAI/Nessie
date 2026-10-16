import { Prisma } from '@prisma/client'

/**
 * UOA organisations map 1:1 to local Organizations, keyed by the stable UOA
 * organisation id (`Organization.externalOrgId`). A UOA login or team
 * switch resolves-or-creates the Organization here, under a per-external-org
 * advisory lock — never through an ambient "oldest organization" lookup
 * (the shared-org model this replaces; see
 * docs/plans/2026-07-10-slack-workspace-login-nessie.md, superseded
 * 2026-08-15). Null `externalOrgId` marks a local-mode organization
 * (bootstrap / no-SSO installs and the generic-OIDC shared org), which keeps
 * its existing behaviour byte-for-byte.
 */

/**
 * Serialize every materialization touching one UOA organisation across
 * replicas and devices. Lock order everywhere this is used: external-org →
 * external-team → user-session / principal locks, so the transactions
 * that combine them can never deadlock on reversed pairs.
 */
export const lockExternalOrganization = async (
  transaction: Prisma.TransactionClient,
  externalOrgId: string,
): Promise<void> => {
  await transaction.$queryRaw(Prisma.sql`
    SELECT 1
    FROM (
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`nessie:external-org:${externalOrgId}`}, 0)
      )
    ) AS acquired
  `)
}

/**
 * Resolve-or-create the local Organization for a UOA organisation. Must run
 * with `lockExternalOrganization` already held in the same transaction. The
 * name is absent for a UOA-bound organization and is never copied from UOA.
 */
export const materializeExternalOrganizationInTransaction = async (
  transaction: Prisma.TransactionClient,
  externalOrgId: string,
): Promise<{ id: string }> => {
  const existing = await transaction.organization.findUnique({
    where: { externalOrgId },
    select: { id: true },
  })
  if (existing) {
    return existing
  }
  return transaction.organization.create({
    data: {
      externalOrgId,
      name: null,
    },
    select: { id: true },
  })
}
