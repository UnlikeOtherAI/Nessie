import { Prisma, type PrismaClient } from '@prisma/client'
import { ensureUoaPrincipalReference } from '@nessie/runtime'

import { lockExternalOrganization } from './external-organization.js'
import { lockExternalTeam } from './team-target.js'
import { UoaSubjectConflictError } from './team-principal.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS, lockUserSessions } from './user-session-lock.js'

/** Where a guest's sign-in lands: their principal and the team they are a guest of. */
export type GuestTeamContext = {
  userId: string
  organizationId: string
  projectId: string
  teamId: string
  /** Inside the team they work as an ordinary member (docs/standards/project-guests.md). */
  orgRole: 'member'
}

/**
 * Where a guest lands. Unlike a member's first entry it creates nothing for
 * the team: the organisation and team must already exist in Nessie, no team
 * room is joined and no automatic membership is queued. Only the person's
 * stable UOA subject reference is made, as for anyone signing in.
 * Their projects are set up when the session is issued (`ensureGuestSetup`).
 *
 * A recovery (team-switch reauthorization) passes the exact user it proved and
 * its account-link claim, which runs under the same locks before anything else.
 */
export const resolveGuestTeamContext = async (
  prisma: PrismaClient,
  input: {
    externalOrgId: string
    externalTeamId: string
    uoaSub: string
    existingUserId?: string
    recoveryLinkClaim?: (transaction: Prisma.TransactionClient, targetOrganizationId: string) => Promise<void>
  },
): Promise<GuestTeamContext | null> => prisma.$transaction(async (tx) => {
  await lockExternalOrganization(tx, input.externalOrgId)
  await lockExternalTeam(tx, input.externalOrgId, input.externalTeamId)
  const team = await tx.team.findUnique({
    where: { externalTeamId: input.externalTeamId },
    select: { id: true, projectId: true, externalOrgId: true, systemManaged: true,
      project: { select: { organizationId: true, organization: { select: { externalOrgId: true } } } } },
  })
  if (!team || team.systemManaged || team.externalOrgId !== input.externalOrgId
    || team.project.organization.externalOrgId !== input.externalOrgId) return null
  const organizationId = team.project.organizationId
  let userId: string
  if (input.existingUserId) {
    await lockUserSessions(tx, input.existingUserId)
    const existing = await tx.user.findUnique({ where: { id: input.existingUserId }, select: { uoaSub: true } })
    if (!existing) return null
    if (existing.uoaSub !== input.uoaSub) throw new UoaSubjectConflictError()
    userId = input.existingUserId
  } else {
    await tx.$queryRaw(Prisma.sql`
      SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`nessie:uoa-principal-sub:${input.uoaSub}`}, 0)))
        AS acquired
    `)
    userId = (await ensureUoaPrincipalReference(tx, input.uoaSub)).id
  }
  if (input.recoveryLinkClaim) await input.recoveryLinkClaim(tx, organizationId)
  return { userId, organizationId, projectId: team.projectId, teamId: team.id, orgRole: 'member' }
}, AUTH_LOCK_TRANSACTION_OPTIONS)
