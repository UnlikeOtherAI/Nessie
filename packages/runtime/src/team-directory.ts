import { getAuthControl, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { freshTeamAuthority } from './team-authority-context.js'
import { createUoaSubjectAssertion, loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { requestUoaOrganization, type UoaOrgRequestDeps } from './uoa-org-request.js'

const role = z.enum(['owner', 'admin', 'member', 'viewer'])
export type TeamDirectoryRole = z.infer<typeof role>
export type TeamDirectoryMember = Readonly<{
  userId: string
  displayName: string
  uoaSubject: string | null
  teamRole: TeamDirectoryRole | null
  organizationRole: TeamDirectoryRole | null
  email: string | null
}>
export type TeamDirectoryDescriptor = Readonly<{
  id: string
  organizationId: string
  name: string
  externalOrgId: string | null
  externalTeamId: string | null
}>
const references = z.object({ subjects: z.array(z.object({
  userId: z.string().uuid(), uoaSubject: z.string().min(1).max(200),
}).strict()).max(100) }).strict()
const localProfiles = z.object({ members: z.array(z.object({
  userId: z.string().uuid(), displayName: z.string().min(1).max(200),
  teamRole: role.nullable(), organizationRole: role.nullable(), email: z.string().max(320).nullable(),
}).strict()).max(10_000) }).strict()
const page = z.object({
  data: z.array(z.object({
    subject: z.string().min(1).max(200).optional(), userId: z.string().min(1).max(200).optional(),
    teamId: z.string().optional(), teamRole: z.string().optional(), role: z.string().optional(),
    displayName: z.string().max(200).nullable().optional(), status: z.string().optional(),
    identity: z.object({ displayName: z.string().max(200).nullable().optional(),
      email: z.string().max(320).nullable().optional(),
    }).passthrough().optional(),
  }).passthrough()).max(100),
  meta: z.object({ hasMore: z.boolean(), nextCursor: z.string().nullable().optional() }).passthrough().optional(),
}).passthrough()

/** Identity-only roster for the admitted team. No profile or membership is mirrored. */
export const readCurrentTeamDirectory = async (deps: UoaOrgRequestDeps = {}): Promise<TeamDirectoryMember[]> => {
  const authority = await freshTeamAuthority()
  const identity = authority.uoaIdentity
  if (!identity) {
    const result = localProfiles.parse(await getAuthControl().getLocalDirectoryProfile(authority.control, {
      purpose: 'current_team_roster',
    }))
    return result.members.map((member) => ({ ...member, uoaSubject: null }))
  }
  const settings = loadUoaDelegatedIdentitySettings()
  if (!settings) throw new TeamScopeError('Live UnlikeOtherAI identity is required.')
  const path = `/org/organisations/${encodeURIComponent(identity.organizationId)}`
    + `/teams/${encodeURIComponent(identity.teamId)}/members`
  const members: TeamDirectoryMember[] = []
  let cursor: string | undefined
  const cursors = new Set<string>()
  for (let index = 0; index < 100; index += 1) {
    const payload = page.parse(await requestUoaOrganization(settings, path, {
      method: 'GET', query: { status: 'ACTIVE', limit: '100', ...(cursor ? { cursor } : {}) },
    }, { ...deps, subjectAssertion: createUoaSubjectAssertion(settings, identity, `${settings.authBaseUrl}/org`) }))
    const liveRows = payload.data.flatMap((row) => {
      const subject = row.subject ?? row.userId
      if (row.teamId && row.teamId !== identity.teamId) throw new TeamScopeError('The live team roster changed scope.')
      const displayName = row.identity?.displayName ?? row.displayName ?? 'Member'
      const teamRole = role.safeParse(row.teamRole ?? row.role)
      return subject && (!row.status || row.status === 'ACTIVE') ? [{ subject, displayName: displayName || 'Member',
        teamRole: teamRole.success ? teamRole.data : null, email: row.identity?.email ?? null,
      }] : []
    })
    const current = await freshTeamAuthority()
    const result = references.parse(await getAuthControl().resolveDirectorySubjects(current.control, {
      purpose: 'live_team_roster', subjects: liveRows.map((row) => row.subject),
    }))
    const ids = new Map(result.subjects.map((row) => [row.uoaSubject, row.userId]))
    for (const row of liveRows) {
      const userId = ids.get(row.subject)
      if (!userId) throw new TeamScopeError('The live team roster has an unresolved subject.')
      // The team roster does not assert an organisation role. A missing role
      // never inherits the requesting person's role or a local SSO mirror.
      members.push({ userId, displayName: row.displayName, uoaSubject: row.subject,
        teamRole: row.teamRole, organizationRole: null, email: row.email,
      })
    }
    if (!payload.meta?.hasMore) return members
    const next = payload.meta.nextCursor
    if (!next || cursors.has(next)) throw new TeamScopeError('The live team roster is incomplete.')
    cursors.add(next)
    cursor = next
  }
  throw new TeamScopeError('The live team roster exceeds its bound.')
}

/** A live label for the original admitted team; it cannot enumerate sibling content. */
export const readCurrentTeamDescriptor = async (deps: UoaOrgRequestDeps = {}): Promise<TeamDirectoryDescriptor> => {
  const authority = await freshTeamAuthority()
  const identity = authority.uoaIdentity
  const ownership = { id: authority.scope.teamId, organizationId: authority.scope.organizationId }
  if (!identity) {
    const result = z.object({ name: z.string().min(1).max(200) }).strict().parse(
      await getAuthControl().getLocalDirectoryProfile(authority.control, { purpose: 'current_team_descriptor' }),
    )
    return { ...ownership, name: result.name, externalOrgId: null, externalTeamId: null }
  }
  const settings = loadUoaDelegatedIdentitySettings()
  if (!settings) throw new TeamScopeError('Live UnlikeOtherAI identity is required.')
  const path = `/org/organisations/${encodeURIComponent(identity.organizationId)}`
    + `/teams/${encodeURIComponent(identity.teamId)}`
  const result = z.object({ id: z.string(), orgId: z.string(), name: z.string().min(1).max(200) }).passthrough().parse(
    await requestUoaOrganization(settings, path, { method: 'GET' }, {
      ...deps, subjectAssertion: createUoaSubjectAssertion(settings, identity, `${settings.authBaseUrl}/org`),
    }),
  )
  await freshTeamAuthority()
  if (result.id !== identity.teamId || result.orgId !== identity.organizationId) {
    throw new TeamScopeError('The live team descriptor changed scope.')
  }
  return { ...ownership, name: result.name, externalOrgId: identity.organizationId, externalTeamId: identity.teamId }
}
