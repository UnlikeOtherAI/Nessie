import type { Prisma } from '@prisma/client'
import { parseUserId, type RunBillingOriginContext } from '@nessie/schemas'

/**
 * Capture the actual payer's stable UOA subject/epoch in the selected team.
 * Ledger rechecks this tuple online at paid dispatch. Billing identity grants
 * no caller context, tool authority, profile ownership or browser session.
 */
export const captureRunBillingOrigin = async (
  client: Pick<Prisma.TransactionClient, 'organization' | 'team' | 'productAccountLink'>,
  input: { organizationId: string; teamId: string; grantorUserId: string },
): Promise<RunBillingOriginContext | null> => {
  const organization = await client.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return null
  const origin = { userId: parseUserId(input.grantorUserId) }
  if (!organization.externalOrgId) return origin
  const [team, link] = await Promise.all([
    client.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } }),
    client.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
      organizationId: input.organizationId, userId: input.grantorUserId, productSlug: 'nessie',
    } }, select: { status: true, uoaSub: true, uoaTokenVersion: true } }),
  ])
  if (team?.externalOrgId !== organization.externalOrgId || !team.externalTeamId
    || link?.status !== 'linked' || !link.uoaSub || link.uoaTokenVersion === null) return null
  return { ...origin, uoaIdentity: { subject: link.uoaSub, organizationId: team.externalOrgId,
    teamId: team.externalTeamId, tokenVersion: link.uoaTokenVersion } }
}
