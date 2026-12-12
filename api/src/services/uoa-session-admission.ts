import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { authorizeUoaRequest } from './uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'

export class UoaSessionAdmissionError extends Error {
  constructor(readonly reason: 'refused' | 'unavailable') {
    super(reason === 'unavailable'
      ? 'UnlikeOtherAI could not verify your access. Please retry.'
      : 'Sign in with UnlikeOtherAI to verify your current team access.')
    this.name = 'UoaSessionAdmissionError'
  }
}

/** Access-session issuance must prove the selected context before publishing token or Me. */
export const assertUoaSessionAdmission = async (
  prisma: PrismaClient,
  input: {
    organizationId: string; teamId: string; providerType: string; uoaIdentity?: UoaSessionIdentity
  },
  authorize = authorizeUoaRequest,
): Promise<string | undefined> => {
  if (input.providerType !== 'uoa') return
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization?.externalOrgId || input.uoaIdentity?.organizationId !== organization.externalOrgId) {
    throw new UoaSessionAdmissionError('refused')
  }
  const authorization = await authorize(organization.externalOrgId, input.uoaIdentity)
  if (authorization.status === 'unavailable') throw new UoaSessionAdmissionError('unavailable')
  if (authorization.status !== 'allowed') throw new UoaSessionAdmissionError('refused')
  if (!(await admitsUoaSelectedTeam(prisma, {
    organizationId: input.organizationId, externalOrganizationId: organization.externalOrgId, teamId: input.teamId,
  }, authorization))) throw new UoaSessionAdmissionError('refused')
  return authorization.role
}
