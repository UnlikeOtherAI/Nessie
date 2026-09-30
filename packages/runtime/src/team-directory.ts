import { getAuthControl, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { freshTeamAuthority } from './team-authority-context.js'
import { createUoaSubjectAssertion, loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { requestUoaOrganization, type UoaOrgRequestDeps } from './uoa-org-request.js'

export type TeamDirectoryMember = Readonly<{ userId: string; displayName: string; uoaSubject: string | null }>
const references = z.object({ subjects: z.array(z.object({
  userId: z.string().uuid(), uoaSubject: z.string().min(1).max(200),
}).strict()).max(100) }).strict()
const localProfiles = z.object({ members: z.array(z.object({
  userId: z.string().uuid(), displayName: z.string().min(1).max(200),
}).strict()).max(10_000) }).strict()
const page = z.object({
  data: z.array(z.object({
    subject: z.string().min(1).max(200).optional(), userId: z.string().min(1).max(200).optional(),
    displayName: z.string().max(200).optional(), status: z.string().optional(),
    identity: z.object({ displayName: z.string().max(200).optional() }).passthrough().optional(),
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
      const displayName = row.identity?.displayName ?? row.displayName
      return subject && displayName && (!row.status || row.status === 'ACTIVE') ? [{ subject, displayName }] : []
    })
    const current = await freshTeamAuthority()
    const result = references.parse(await getAuthControl().resolveDirectorySubjects(current.control, {
      purpose: 'live_team_roster', subjects: liveRows.map((row) => row.subject),
    }))
    const ids = new Map(result.subjects.map((row) => [row.uoaSubject, row.userId]))
    for (const row of liveRows) {
      const userId = ids.get(row.subject)
      if (userId) members.push({ userId, displayName: row.displayName, uoaSubject: row.subject })
    }
    if (!payload.meta?.hasMore) return members
    const next = payload.meta.nextCursor
    if (!next || cursors.has(next)) throw new TeamScopeError('The live team roster is incomplete.')
    cursors.add(next)
    cursor = next
  }
  throw new TeamScopeError('The live team roster exceeds its bound.')
}
