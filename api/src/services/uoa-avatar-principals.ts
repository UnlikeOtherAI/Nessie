import type { PrismaClient } from '@prisma/client'

const NESSIE_PRODUCT_SLUG = 'nessie'

export type UoaAvatarPrisma = Pick<PrismaClient, 'productAccountLink'>

export type UoaUserPrisma = Pick<PrismaClient, 'user'>

export type UoaTeamPrisma = Pick<PrismaClient, 'team'>

export type UoaTeam = {
  // The UOA organisation id — `Team.externalOrgId`. Null for a team bound
  // to a UOA team without one; the `/org/*` routes are unreachable without it,
  // so such a team can only use the `/domain/*` relay.
  externalOrgId: string | null
  // The UOA team id — `Team.externalTeamId`.
  externalTeamId: string
  name: string
}

/**
 * The UOA subject for a Nessie user, or null when the user has never linked.
 * Scoped to the caller's organization: the `(organizationId, userId,
 * productSlug)` key is what stops one tenant resolving another tenant's users.
 */
export const resolveUoaAvatarSubject = async (
  prisma: UoaAvatarPrisma,
  input: { organizationId: string; userId: string },
): Promise<string | null> => {
  const link = await prisma.productAccountLink.findUnique({
    where: {
      organizationId_userId_productSlug: {
        organizationId: input.organizationId,
        productSlug: NESSIE_PRODUCT_SLUG,
        userId: input.userId,
      },
    },
    select: { status: true, uoaSub: true },
  })
  return link?.status === 'linked' && link.uoaSub ? link.uoaSub : null
}

/**
 * The acting user's OWN stable UOA subject, or null when this account is not a
 * UOA principal. Read from `User.uoaSub` — the subject a UOA login is keyed by
 * — and never from anything in the request: the `/domain/*` mutations apply no
 * check of their own, so a caller-supplied subject would let anyone rewrite any
 * person's picture in the whole UOA domain.
 */
export const resolveOwnUoaSubject = async (
  prisma: UoaUserPrisma,
  userId: string,
): Promise<string | null> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { uoaSub: true },
  })
  return user?.uoaSub ?? null
}

/**
 * The UOA team behind the actor's session team, or null when there is no
 * team in context or the team was never bound to a UOA team (a purely
 * local team). Current-team routes scope through the actor's organization.
 * The team picker instead supplies `userId` and requires that user's team
 * membership, which safely covers teams in every organization the user
 * belongs to.
 */
export const resolveUoaTeam = async (
  prisma: UoaTeamPrisma,
  input: {
    organizationId?: string
    teamId: string | null | undefined
    userId?: string
  },
): Promise<UoaTeam | null> => {
  if (!input.teamId || (!input.organizationId && !input.userId)) {
    return null
  }
  const team = await prisma.team.findFirst({
    where: {
      id: input.teamId,
      ...(input.organizationId
        ? { project: { organizationId: input.organizationId } }
        : {}),
      ...(input.userId ? { members: { some: { userId: input.userId } } } : {}),
    },
    select: { externalOrgId: true, externalTeamId: true, name: true },
  })
  return team?.externalTeamId
    ? {
      externalOrgId: team.externalOrgId ?? null,
      externalTeamId: team.externalTeamId,
      name: team.name,
    }
    : null
}

