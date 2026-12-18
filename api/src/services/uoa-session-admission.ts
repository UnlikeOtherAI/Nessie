import type { PrismaClient } from '@prisma/client'
import { isFullUoaRole, type UoaSessionIdentity } from '@nessie/schemas'
import { ensureGuestSetup } from './guest-setup.js'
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

/**
 * A guest's projects are set up the first time their session is made, and the
 * limit to those projects ends when UnlikeOtherAI makes them a full member of
 * the team (docs/standards/project-guests.md).
 */
const reconcileGuestSetup = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string },
  identity: UoaSessionIdentity,
  authorization: Extract<Awaited<ReturnType<typeof authorizeUoaRequest>>, { status: 'allowed' }>,
): Promise<void> => {
  const { teamId, userId } = input
  const { guest } = authorization
  if (!guest && !isFullUoaRole(authorization.teamRoles?.[identity.teamId])) return
  const team = await prisma.team.findFirst({
    where: { id: teamId, externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      project: { organizationId: input.organizationId }, systemManaged: false },
    select: { id: true },
  })
  if (!team) return
  if (guest) await ensureGuestSetup(prisma, { organizationId: input.organizationId, teamId, userId, standing: guest })
  else await prisma.guestSetup.deleteMany({ where: { teamId, userId } })
}

/** Access-session issuance must prove the selected context before publishing token or Me. */
export const assertUoaSessionAdmission = async (
  prisma: PrismaClient,
  input: {
    organizationId: string; teamId: string; userId: string; providerType: string; uoaIdentity?: UoaSessionIdentity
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
  await reconcileGuestSetup(prisma, input, input.uoaIdentity, authorization)
  if (!(await admitsUoaSelectedTeam(prisma, {
    organizationId: input.organizationId, externalOrganizationId: organization.externalOrgId, teamId: input.teamId,
    userId: input.userId,
  }, authorization))) throw new UoaSessionAdmissionError('refused')
  return authorization.role
}
