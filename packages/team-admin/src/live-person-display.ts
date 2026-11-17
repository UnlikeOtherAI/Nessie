import { Prisma, type PrismaClient, type UoaAssuranceCredential } from '@prisma/client'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { createLiveOrganizationCache, liveCacheKey, decodePrismaJsonRow } from '@nessie/runtime'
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
  resolvePage?(prisma: Pick<PrismaClient, '$queryRaw'>, input: LivePersonDisplayInput): Promise<LivePersonDisplay[]>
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
  const resolve = async (
    prisma: DisplayPrisma, input: LivePersonDisplayInput, readDeps: UoaRosterDeps = deps,
  ): Promise<LivePersonDisplay[]> => {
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
      select: { externalTeamId: true } })
    const identity = input.identity
    if (!team?.externalTeamId || !identity || identity.tokenVersion === null
      || identity.organizationId !== externalOrgId
      || identity.teamId !== team.externalTeamId) {
      throw new UoaRosterIdentityError('The selected team proof is unavailable.')
    }
    const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, uoaSub: true } })
    if (users.some(user => !user.uoaSub)) throw new UoaRosterIdentityError('A person has an unresolved identity binding.')
    const subjects = users.map(user => user.uoaSub!).sort()
    const key = liveCacheKey(externalOrgId, identity, team.externalTeamId, ...subjects)
    return displays.read(key, externalOrgId, async () => {
      const people = new Map<string, TeamMemberRecord>()
      const subjectDeps = await withUoaRosterSubjectAssertion({ externalOrgId, externalTeamId: team.externalTeamId! },
        identity, readDeps)
      for (let index = 0; index < subjects.length; index += 100) {
        const selected = subjects.slice(index, index + 100)
        const page = await listTeamMembers({ externalOrgId, externalTeamId: team.externalTeamId! },
          { subjectIds: selected, status: 'all', limit: 100 }, subjectDeps)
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
  const resolvePage = async (prisma: Pick<PrismaClient, '$queryRaw'>, input: LivePersonDisplayInput) => {
    const ids = [...new Set(input.userIds)]
    if (!ids.length) return []
    if (ids.length > 1000) throw new UoaRosterUnavailableError('The requested people page is too large.')
    const rows = await prisma.$queryRaw<Array<{ organization: { externalOrgId: string | null };
      team: { externalTeamId: string } | null; custody: unknown; people: Array<{ id: string; uoaSub: string | null;
        displayName: string | null; email: string | null; avatarUrl: string | null;
        avatarAttachmentId: string | null; localActive: boolean }> }>>(Prisma.sql`
      SELECT jsonb_build_object('externalOrgId', o.external_org_id) AS organization, to_jsonb(c) AS custody,
        CASE WHEN t.id IS NOT NULL AND t.external_org_id = o.external_org_id AND p.id IS NOT NULL
          THEN jsonb_build_object('externalTeamId', t.external_team_id) END AS team,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'uoaSub', u.uoa_sub,
          'displayName', CASE WHEN u.uoa_sub IS NULL THEN u.display_name END,
          'email', CASE WHEN u.uoa_sub IS NULL THEN u.email END,
          'avatarUrl', CASE WHEN u.uoa_sub IS NULL THEN u.avatar_url END,
          'avatarAttachmentId', CASE WHEN u.uoa_sub IS NULL THEN u.avatar_attachment_id END,
          'localActive', EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = o.id
            AND m.user_id = u.id AND m.deactivated_at IS NULL)
            AND EXISTS (SELECT 1 FROM team_members m
              WHERE m.team_id = ${input.teamId}::uuid AND m.user_id = u.id)))
          FROM users u WHERE u.id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})), '[]'::jsonb) AS people
      FROM organizations o LEFT JOIN teams t ON t.id = ${input.teamId}::uuid
        AND t.external_team_id IS NOT NULL
      LEFT JOIN projects p ON p.id = t.project_id AND p.organization_id = o.id
      LEFT JOIN uoa_assurance_credentials c ON c.id = ${input.identity?.assuranceCredentialId ?? null}::uuid
      WHERE o.id = ${input.organizationId}::uuid
    `)
    const source = rows[0]
    // Reuse the canonical resolver, including its identity fence, UOA paging,
    // bounded display cache and unavailable/error contracts. Only IO is batched.
    const references = {
      organization: { findUnique: async () => source?.organization ?? null },
      team: { findFirst: async () => source?.team ?? null },
      user: { findMany: async () => source?.people.filter(person => source.organization.externalOrgId
        ? true : person.uoaSub === null && person.localActive) ?? [] },
    } as unknown as DisplayPrisma
    const credential = decodePrismaJsonRow<UoaAssuranceCredential>('UoaAssuranceCredential', source?.custody)
    const custody = { uoaAssuranceCredential: { findUnique: async ({ where }: { where: { id: string } }) =>
      credential?.id === where.id ? credential : null } } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>
    const resolver = deps.assuranceResolver
    return resolve(references, input, resolver ? { ...deps,
      assuranceResolver: scope => resolver(scope, custody) } : deps)
  }
  return { resolve, resolvePage,
    invalidateOrganization: externalOrgId => displays.invalidateOrganization(externalOrgId) }
}
