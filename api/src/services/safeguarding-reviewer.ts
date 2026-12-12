import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { requireSafeguardingReviewer } from '@nessie/team-admin'

/** The reviewer's live directory: every organisation (by UOA id) they can switch into. */
export type ReviewerDirectoryRead = (identity: UoaSessionIdentity) => Promise<{ entries: { organizationId: string }[] }>

/**
 * A safeguarding reviewer never reviews their own organisation
 * (docs/standards/safeguarding-review.md → "The reviewers' page"). The local
 * rows name every organisation the reviewer has ever been a member of here;
 * the sign-in provider names the ones they belong to now, including one they
 * have never opened in Nessie. Both are excluded: on a provider session the
 * reviewer's live directory (`/org/me`, every organisation they can switch
 * into) is read on every request, and a directory that cannot be read refuses
 * the request rather than guessing that the reviewer is an outsider.
 */
export const requireOutsideSafeguardingReviewer = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  readDirectory: ReviewerDirectoryRead,
): Promise<Awaited<ReturnType<typeof requireSafeguardingReviewer>>> => {
  const reviewer = await requireSafeguardingReviewer(prisma, actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  const identity = actor.actionContext.uoaIdentity
  if (!identity) return reviewer
  const directory = await readDirectory(identity)
  const externalOrgIds = [...new Set(directory.entries.map((entry) => entry.organizationId))]
  if (externalOrgIds.length === 0) return reviewer
  const providerOrganizations = await prisma.organization.findMany({
    where: { externalOrgId: { in: externalOrgIds } },
    select: { id: true },
  })
  return {
    ...reviewer,
    ownOrganizationIds: [...new Set([...reviewer.ownOrganizationIds, ...providerOrganizations.map((row) => row.id)])],
  }
}
