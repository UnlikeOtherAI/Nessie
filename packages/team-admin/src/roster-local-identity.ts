import type { PrismaClient } from '@prisma/client'

/**
 * Resolve UOA subjects to the local Nessie principal ids **inside one
 * organization**.
 *
 * `User.uoaSub` is unique GLOBALLY, so the obvious query —
 * `user.findMany({ where: { uoaSub: { in: subs } } })` — crosses tenant
 * boundaries. `OrganizationPrincipal` is the stable, organization-scoped
 * attribution anchor; its existence does not grant membership or access.
 *
 * A returned `userId` means "the attribution anchor for this subject in this
 * organization, when one exists" — never an identity or access claim about the
 * subject. Current membership is checked separately against live UOA.
 */
export const resolveLocalUserIdsByUoaSub = async (
  prisma: Pick<PrismaClient, 'organizationPrincipal'>,
  organizationId: string,
  uoaSubs: readonly string[],
): Promise<Map<string, string>> => {
  const subs = [...new Set(uoaSubs.filter((sub) => sub.length > 0))]
  if (subs.length === 0) return new Map()

  const principals = await prisma.organizationPrincipal.findMany({
    where: { organizationId, uoaSub: { in: subs } },
    select: { userId: true, uoaSub: true },
  })

  return new Map(
    principals
      .filter((principal): principal is { userId: string; uoaSub: string } => principal.uoaSub !== null)
      .map((principal) => [principal.uoaSub, principal.userId]),
  )
}

/** Resolve a human's UOA subject from its organization-scoped stable anchor. */
export const resolveUoaSubByLocalUserId = async (
  prisma: Pick<PrismaClient, 'organizationPrincipal'>,
  organizationId: string,
  userId: string,
): Promise<string | null> => {
  const principal = await prisma.organizationPrincipal.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { uoaSub: true },
  })
  return principal?.uoaSub ?? null
}
