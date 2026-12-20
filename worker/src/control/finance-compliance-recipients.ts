import type { Prisma, PrismaClient } from '@prisma/client'
import { canUseTeamSection } from '@nessie/db'
import { AuthorizedActionContextSchema, isFullUoaRole, type TeamMemberRecord } from '@nessie/schemas'
import {
  checkPolicy,
  listTeamMembers,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from '@nessie/team-admin'

const MAX_UOA_ROSTER_PAGES = 50

export type FinanceComplianceMemberRole = 'owner' | 'admin' | 'member'

export type ListUoaFinanceTeamMembersFn = (
  team: UoaRosterTeam,
  query: { status: 'ACTIVE'; limit: number; cursor?: string },
  deps?: UoaRosterDeps,
) => Promise<{
  items: TeamMemberRecord[]
  meta: { hasMore: boolean; nextCursor: string | null }
}>

export interface PreloadedUoaTeamRoster {
  kind: 'uoa'
  members: Array<{
    uoaSub: string
    userId?: string | null
    orgRole: string | null
    teamRole: string | null
    status: string | null
  }>
}

export interface LocalTeamRosterMarker {
  kind: 'local'
}

export type ComplianceTeamRoster = PreloadedUoaTeamRoster | LocalTeamRosterMarker

/** Canonical UOA organisation role mapping matching api/src/services/uoa-roles.ts. */
export function mapUoaFinanceRole(role: string | null | undefined): FinanceComplianceMemberRole | null {
  switch ((role ?? '').trim().toLowerCase()) {
    case 'owner':
      return 'owner'
    case 'admin':
    case 'lead':
      return 'admin'
    case 'member':
      return 'member'
    default:
      return null
  }
}

/**
 * Resolve authoritative team membership BEFORE opening a DB transaction so UOA
 * roster HTTP calls never execute under Postgres locks.
 */
export async function preloadComplianceTeamRoster(
  prisma: PrismaClient,
  scope: { organizationId: string; teamId: string },
  listUoaMembers?: ListUoaFinanceTeamMembersFn,
): Promise<ComplianceTeamRoster> {
  const team = typeof prisma.team?.findUnique === 'function'
    ? await prisma.team.findUnique({
        where: { id: scope.teamId },
        select: {
          externalOrgId: true,
          externalTeamId: true,
          project: { select: { organization: { select: { externalOrgId: true } } } },
        },
      })
    : null
  const externalOrgId = team?.externalOrgId ?? team?.project?.organization?.externalOrgId ?? null
  const externalTeamId = team?.externalTeamId ?? null
  if (!externalOrgId) {
    return { kind: 'local' }
  }
  if (!externalTeamId) {
    return { kind: 'uoa', members: [] }
  }
  const reader: ListUoaFinanceTeamMembersFn = listUoaMembers
    ?? ((target, query, deps) => listTeamMembers(target, query, deps ?? {}, true))
  const target: UoaRosterTeam = { externalOrgId, externalTeamId }
  const members: PreloadedUoaTeamRoster['members'] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < MAX_UOA_ROSTER_PAGES; page += 1) {
    const res = await reader(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) })
    for (const item of res.items) {
      if (item.status !== 'ACTIVE' || !isFullUoaRole(item.teamRole)) continue
      members.push({
        uoaSub: item.uoaSub,
        userId: item.userId ?? null,
        orgRole: item.orgRole ?? null,
        teamRole: item.teamRole ?? null,
        status: item.status ?? null,
      })
    }
    if (!res.meta.hasMore) {
      return { kind: 'uoa', members }
    }
    if (!res.meta.nextCursor || seenCursors.has(res.meta.nextCursor)) {
      throw new Error('uoa_roster_pagination_loop')
    }
    cursor = res.meta.nextCursor
    seenCursors.add(cursor)
  }
  throw new Error('uoa_roster_page_limit_exceeded')
}

async function resolveCandidates(
  tx: Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
  roster: ComplianceTeamRoster,
): Promise<Array<{ userId: string; orgRole: FinanceComplianceMemberRole }>> {
  if (roster.kind === 'uoa') {
    const unresolvedSubs = Array.from(new Set(
      roster.members.filter(m => !m.userId && m.uoaSub).map(m => m.uoaSub),
    ))
    const subToUserId = new Map<string, string>()
    if (unresolvedSubs.length > 0 && typeof tx.user?.findMany === 'function') {
      const users = await tx.user.findMany({
        where: { uoaSub: { in: unresolvedSubs } },
        select: { id: true, uoaSub: true },
      })
      for (const u of users) {
        if (u.uoaSub) subToUserId.set(u.uoaSub, u.id)
      }
    }
    const candidates: Array<{ userId: string; orgRole: FinanceComplianceMemberRole }> = []
    const seen = new Set<string>()
    for (const m of roster.members) {
      if (m.status !== 'ACTIVE' || !isFullUoaRole(m.teamRole)) continue
      const orgRole = mapUoaFinanceRole(m.orgRole)
      if (!orgRole) continue
      const userId = m.userId ?? subToUserId.get(m.uoaSub) ?? null
      if (!userId || seen.has(userId)) continue
      seen.add(userId)
      candidates.push({ userId, orgRole })
    }
    return candidates
  }

  // Local install: active local team membership + active local organisation membership;
  // Finance authority uses ONLY the organisation role (never the team role).
  const members = await tx.teamMember.findMany({
    where: {
      teamId: scope.teamId,
      user: { organizationMembers: { some: { organizationId: scope.organizationId, deactivatedAt: null } } },
    },
    select: {
      userId: true,
      user: {
        select: {
          organizationMembers: {
            where: { organizationId: scope.organizationId, deactivatedAt: null },
            select: { role: true },
            take: 1,
          },
        },
      },
    },
  })
  const candidates: Array<{ userId: string; orgRole: FinanceComplianceMemberRole }> = []
  const seen = new Set<string>()
  for (const m of members) {
    if (seen.has(m.userId)) continue
    seen.add(m.userId)
    const orgRole = mapUoaFinanceRole(m.user?.organizationMembers?.[0]?.role)
    if (!orgRole) continue
    candidates.push({ userId: m.userId, orgRole })
  }
  return candidates
}

/**
 * Filter authoritative team members down to those who can reach Finance in this
 * team (canonical Finance section enabled + `finance_cash:view` policy allowed
 * under their single canonical organisation role).
 */
export async function resolveFinanceComplianceRecipientUserIds(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; obligationId: string },
  roster: ComplianceTeamRoster,
): Promise<string[]> {
  const candidates = await resolveCandidates(tx, input, roster)
  const eligible: string[] = []
  for (const candidate of candidates) {
    const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: candidate.userId, roles: [candidate.orgRole] },
      tenant: { organizationId: input.organizationId, teamId: input.teamId },
      actionContext: { requestId: `finance-compliance-reminder:${input.obligationId}` },
    })
    if (!(await canUseTeamSection(tx, actorContext, 'finance'))) continue
    if (!(await checkPolicy(tx, actorContext, 'finance_cash', 'view')).allowed) continue
    eligible.push(candidate.userId)
  }
  return eligible
}
