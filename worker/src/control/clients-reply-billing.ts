import type { Prisma } from '@prisma/client'
import { parseUserId, type RunBillingOriginContext } from '@nessie/schemas'

/**
 * Each arrival spends under the manager's standing channel delegation. Capture
 * its stable subject/epoch in the selected team before enqueue, independently
 * of the agent actor. Ledger rechecks this exact tuple online at paid dispatch.
 * No person, profile or identity authority is created here.
 */
export const captureClientsReplyBillingOrigin = async (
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
