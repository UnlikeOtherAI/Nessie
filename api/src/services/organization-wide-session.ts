import type { PrismaClient } from '@prisma/client'
import { enterOrganizationWideTeam } from '@nessie/team-admin'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { assertUoaSessionAdmission, UoaSessionAdmissionError } from './uoa-session-admission.js'
import type { authorizeUoaRequest } from './uoa-request-authorization.js'

import {
  readEnteredOrganizationWideTeam,
  rememberEnteredOrganizationWideTeam,
} from './auth-session-registry.js'

export type EnteredOrganizationWideTeam = {
  organizationId: string
  projectId: string
  role: string
  teamId: string
}

/**
 * Where a refreshed session lands when it had entered an organisation-wide
 * team (docs/standards/team-model.md → organisation-wide teams).
 *
 * A refresh rebuilds a session from what the identity provider proves — a UOA
 * session from the team its credential was issued for, a local one from the
 * person's oldest membership — and an organisation-wide team is entered
 * without either, so the session remembers it (`switchActorContext`). It is
 * entered again exactly as a switch enters it: the person must still be an
 * active member of its organisation, and a UOA session must still be in that
 * organisation (`organizationId`, the organisation its credential proves).
 * Anything else forgets the team and the refresh lands where it always did.
 */
export const resolveEnteredOrganizationWideTeam = async (
  prisma: PrismaClient,
  input: {
    /** The organisation a UOA session's credential is in; null for a local session. */
    organizationId: string | null
    sessionId: string
    userId: string
    identity?: UoaSessionIdentity
  },
  authorize?: typeof authorizeUoaRequest,
): Promise<EnteredOrganizationWideTeam | null> => {
  const teamId = await readEnteredOrganizationWideTeam(prisma, input.sessionId)
  if (!teamId) return null
  const forget = async (): Promise<null> => {
    await rememberEnteredOrganizationWideTeam(prisma, { sessionId: input.sessionId, teamId: null })
    return null
  }
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { project: { select: { organizationId: true } } },
  })
  const organizationId = team?.project.organizationId
  if (!organizationId || (input.organizationId !== null && organizationId !== input.organizationId)) {
    return forget()
  }
  if (input.organizationId !== null) {
    try {
      await assertUoaSessionAdmission(prisma, {
        organizationId, teamId, providerType: 'uoa', uoaIdentity: input.identity,
      }, authorize)
    } catch (error) {
      if (error instanceof UoaSessionAdmissionError && error.reason === 'refused') return forget()
      throw error
    }
  }
  const entered = await enterOrganizationWideTeam(prisma, {
    organizationId,
    teamId,
    userId: input.userId,
  })
  const member = entered
    ? await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: input.userId } },
        select: { role: true },
      })
    : null
  if (!entered || !member) return forget()
  return { organizationId, projectId: entered.projectId, role: member.role, teamId: entered.teamId }
}
