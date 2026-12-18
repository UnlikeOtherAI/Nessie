import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { createLiveOrganizationCache, liveCacheKey } from '@nessie/runtime'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { withUoaRosterSubjectAssertion, UoaRosterIdentityError, UoaRosterUnavailableError,
  type UoaRosterDeps } from './uoa-org-roster.js'

export type LivePersonDisplay = {
  userId: string; subject: string | null; displayName: string | null; email: string | null; avatarUrl: string | null
  avatarAttachmentId?: string | null
  lifecycle: string | null
}
type DisplayPrisma = Pick<PrismaClient, 'organization' | 'team' | 'user'>
export type LivePersonDisplayInput = {
  organizationId: string; teamId: string; userIds: readonly string[]; identity?: UoaSessionIdentity
}
export type LivePersonDisplayResolver = {
  resolve(prisma: DisplayPrisma, input: LivePersonDisplayInput): Promise<LivePersonDisplay[]>
  invalidateOrganization(externalOrgId: string): void
}

/** One application's bounded display reuse; no mutable identity directory exists at import time. */
export const createLivePersonDisplayResolver = (deps: UoaRosterDeps = {}): LivePersonDisplayResolver => {
  const displays = createLiveOrganizationCache<LivePersonDisplay[]>({
    copy: rows => rows.map(row => ({ ...row })), maxEntries: 200, maxInFlight: 20, maxWeight: 20_000,
    ttlMs: 30_000, weigh: rows => rows.length,
    overloaded: () => new UoaRosterUnavailableError('The current people directory is busy.'),
  })

  /** Hydrate already-authorized product references through the existing exact-team roster.
   * This is display data only; an absent row means unavailable identity, never deleted person.
   * No caller may fall back to a durable UOA profile or use this result for admission. */
  const resolve = async (prisma: DisplayPrisma, input: LivePersonDisplayInput): Promise<LivePersonDisplay[]> => {
    const userIds = [...new Set(input.userIds)].sort()
    if (!userIds.length) return []
    if (userIds.length > 1000) throw new UoaRosterUnavailableError('The requested people page is too large.')
    const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true } })
    if (!organization) throw new UoaRosterIdentityError('The selected organisation is unavailable.')
    if (!organization.externalOrgId) {
      const rows = await prisma.user.findMany({ where: { id: { in: userIds }, uoaSub: null,
        organizationMembers: { some: { organizationId: input.organizationId, deactivatedAt: null } },
        teamMembers: { some: { teamId: input.teamId } } },
        select: { id: true, displayName: true, email: true, avatarUrl: true,avatarAttachmentId:true } })
      return rows.map(row => ({ userId: row.id, subject: null, displayName: row.displayName,
        email: row.email, avatarUrl: row.avatarUrl,avatarAttachmentId:row.avatarAttachmentId, lifecycle: null }))
    }
    const externalOrgId = organization.externalOrgId
    const team = await prisma.team.findFirst({ where: { id: input.teamId, externalOrgId,
      project: { organizationId: input.organizationId }, externalTeamId: { not: null } },
      select: { externalTeamId: true, guestSetups: { where: { user: { uoaSub: input.identity?.subject ?? '' } },
        select: { userId: true } } } })
    const identity = input.identity
    if (!team?.externalTeamId || !identity || identity.tokenVersion === null
      || identity.organizationId !== externalOrgId
      || identity.teamId !== team.externalTeamId) {
      throw new UoaRosterIdentityError('The selected team proof is unavailable.')
    }
    // UnlikeOtherAI answers no roster read made as a guest of the team, so for
    // one (docs/standards/project-guests.md) Nessie reads the names itself. The
    // people asked about are ones the caller already decided they may see.
    const viewerIsGuest = team.guestSetups.length > 0
    const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, uoaSub: true } })
    if (users.some(user => !user.uoaSub)) throw new UoaRosterIdentityError('A person has an unresolved identity binding.')
    const subjects = users.map(user => user.uoaSub!).sort()
    const key = liveCacheKey(externalOrgId, identity, team.externalTeamId, viewerIsGuest ? 'product' : 'viewer',
      ...subjects)
    return displays.read(key, externalOrgId, async () => {
      const people = new Map<string, TeamMemberRecord>()
      const subjectDeps = viewerIsGuest ? deps
        : await withUoaRosterSubjectAssertion({ externalOrgId, externalTeamId: team.externalTeamId! }, identity, deps)
      for (let index = 0; index < subjects.length; index += 100) {
        const selected = subjects.slice(index, index + 100)
        const page = await listTeamMembers({ externalOrgId, externalTeamId: team.externalTeamId! },
          // A guest named on something is shown by name, as anyone is.
          { subjectIds: selected, status: 'all', limit: 100, includeGuests: true }, subjectDeps)
        if (page.meta.hasMore) throw new UoaRosterUnavailableError('The current people response is incomplete.')
        for (const person of page.items) {
          if (!selected.includes(person.uoaSub) || people.has(person.uoaSub)) {
            throw new UoaRosterUnavailableError('The current people response has an invalid subject.')
          }
          people.set(person.uoaSub, person)
        }
      }
      return users.map(user => {
        const person = people.get(user.uoaSub!)
        return { userId: user.id, subject: user.uoaSub, displayName: person?.displayName ?? null,
          email: person?.email ?? null, avatarUrl: person?.avatarImageUrl ?? null, lifecycle: person?.status ?? null }
      })
    })
  }
  return { resolve, invalidateOrganization: externalOrgId => displays.invalidateOrganization(externalOrgId) }
}
