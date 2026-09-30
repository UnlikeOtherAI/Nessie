import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readUoaOrgMe, type TeamAdmission } from '@nessie/runtime'
import { TeamRecordSchema, type TeamRecord } from '@nessie/schemas'
import { z } from 'zod'

import { requireStructureName } from './project-validation.js'
import { createUoaTeamTeam } from './uoa-org-provisioning.js'
import { delegatedSettings, withUoaRosterSubjectAssertion } from './uoa-org-roster.js'
import { orgPath, requireSettings, rosterRequest, type UoaRosterDeps } from './uoa-org-request.js'

const intentSchema = z.object({
  intentId: z.string().uuid(), intentFence: z.string().regex(/^[0-9a-f]{64}$/), expiresAt: z.number().int().positive(),
}).strict()
const bindingSchema = z.object({
  id: z.string().uuid(), organizationId: z.string().uuid(), createdAt: z.string().datetime(),
  callProvider: z.literal('google_meet'), name: z.string().min(1).max(200).optional(),
  memberCount: z.literal(1).optional(),
}).strict()
const descriptorSchema = z.object({
  id: z.string().min(1), orgId: z.string().min(1), name: z.string().min(1).max(200),
}).passthrough()
const membersSchema = z.object({
  data: z.array(z.object({
    subject: z.string().min(1).optional(), userId: z.string().min(1).optional(), teamId: z.string().optional(),
    status: z.string().optional(),
  }).passthrough()).max(100),
  meta: z.object({ hasMore: z.boolean(), nextCursor: z.string().nullable().optional() }).passthrough().optional(),
}).passthrough()

type Creator = { organizationId: string; userId: string }
const requireCreator = (authority: TeamAdmission, input: Creator): void => {
  if (authority.scope.organizationId !== input.organizationId || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== input.userId || !['interactive_session', 'job_receipt'].includes(authority.control.kind)
    || !['owner', 'admin'].includes(authority.organizationRole ?? '')) {
    throw new TeamScopeError('Team creation requires the original interactive organisation administrator.')
  }
}

/** Actual new-Team membership, read through the original person; it creates no new Team scope. */
const readCreatedTeam = async (
  original: TeamAdmission,
  team: { externalOrgId: string; externalTeamId: string },
  deps: UoaRosterDeps,
): Promise<{ name: string; memberCount: number }> => {
  const authority = await freshTeamAuthority()
  const identity = authority.uoaIdentity
  const originalIdentity = original.uoaIdentity
  if (!identity || !originalIdentity || identity.organizationId !== team.externalOrgId
    || identity.subject !== originalIdentity.subject
    || identity.tokenVersion !== originalIdentity.tokenVersion) throw new TeamScopeError()
  const live = z.object({ org: z.object({ org_id: z.string(), org_role: z.string(),
    teams: z.array(z.string()) }).passthrough() })
    .passthrough().parse(await readUoaOrgMe(delegatedSettings(), identity, deps))
  if (live.org.org_id !== team.externalOrgId || !live.org.teams.includes(team.externalTeamId)
    || !['owner', 'admin'].includes(live.org.org_role)) throw new TeamScopeError('The created Team is no longer held by its creator.')
  const asserted = withUoaRosterSubjectAssertion(team, identity, deps)
  const path = `${orgPath(team)}/teams/${encodeURIComponent(team.externalTeamId)}`
  const descriptor = descriptorSchema.parse(await rosterRequest(requireSettings(), path, { method: 'GET' }, asserted))
  if (descriptor.id !== team.externalTeamId || descriptor.orgId !== team.externalOrgId) throw new TeamScopeError()
  const subjects = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 100; page += 1) {
    const result = membersSchema.parse(await rosterRequest(requireSettings(), `${path}/members`, {
      method: 'GET', query: { status: 'ACTIVE', limit: '100', ...(cursor ? { cursor } : {}) },
    }, asserted))
    for (const member of result.data) {
      if (member.teamId && member.teamId !== team.externalTeamId) throw new TeamScopeError()
      const subject = member.subject ?? member.userId
      if (subject && (!member.status || member.status === 'ACTIVE')) subjects.add(subject)
    }
    if (!result.meta?.hasMore) {
      if (!subjects.has(identity.subject)) throw new TeamScopeError('The creator is not a current member of the new Team.')
      await freshTeamAuthority()
      return { name: descriptor.name, memberCount: subjects.size }
    }
    const next = result.meta.nextCursor
    if (!next || cursors.has(next)) throw new TeamScopeError('The created Team roster is incomplete.')
    cursors.add(next)
    cursor = next
  }
  throw new TeamScopeError('The created Team roster exceeds its bound.')
}

/**
 * Create directory structure through its real authority. Neither branch creates
 * sibling product content, changes the original Team admission, or accepts a project id.
 */
export const createTeamForUser = async (
  _prisma: PrismaClient,
  input: Creator & { name: string; slug?: string },
  deps: UoaRosterDeps = {},
): Promise<TeamRecord> => {
  const name = requireStructureName(input.name, 'Team')
  const original = await freshTeamAuthority()
  requireCreator(original, input)
  const identity = original.uoaIdentity
  if (!identity) {
    const binding = bindingSchema.parse(await getAuthControl().beginPurposeCapability(original.control, {
      purpose: 'create_local_team', name,
    }))
    if (binding.organizationId !== input.organizationId || !binding.name || binding.memberCount !== 1) {
      throw new TeamScopeError()
    }
    return TeamRecordSchema.parse({ ...binding, projectIds: [], viewerIsMember: true })
  }

  // The fixed preflight privately resolves a job's original interactive SID.
  // Configured work is refused here before any upstream creation side effect.
  const intent = intentSchema.parse(await getAuthControl().beginPurposeCapability(original.control, {
    purpose: 'prepare_team_creation',
  }))
  if (intent.expiresAt <= Date.now()) throw new TeamScopeError('Team creation intent has expired.')
  const fresh = await freshTeamAuthority()
  requireCreator(fresh, input)
  const created = Object.freeze(await createUoaTeamTeam({
    externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
  }, { name, ...(input.slug ? { slug: input.slug } : {}) }, withUoaRosterSubjectAssertion({
    externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
  }, fresh.uoaIdentity ?? undefined, deps)))
  const witnessed = new WeakSet<object>([created])
  let profile: Awaited<ReturnType<typeof readCreatedTeam>> | undefined
  const verifier = createAuthControlAdmitter({ verify: async (proof) => {
    if (!proof || typeof proof !== 'object' || proof !== created || !witnessed.has(proof)
      || intent.expiresAt <= Date.now() || created.externalOrgId !== identity.organizationId) throw new TeamScopeError()
    const current = await freshTeamAuthority()
    requireCreator(current, input)
    profile = await readCreatedTeam(original, created, deps)
    const final = await freshTeamAuthority()
    requireCreator(final, input)
    return {
      ...final.control, kind: 'verified_uoa_binding',
      issuerId: original.control.kind === 'job_receipt' ? 'nessie.uoa.team-create-job.v1' : 'nessie.uoa.team-create.v1',
      externalOrganizationId: created.externalOrgId, externalTeamId: created.externalTeamId,
      evidenceDigest: createHash('sha256').update(JSON.stringify({
        original: final.control.evidenceDigest, created, intentId: intent.intentId, profile,
      })).digest('hex'),
      expiresAt: Math.min(final.control.expiresAt, intent.expiresAt, Date.now() + 30_000),
    }
  } })
  const cap = await verifier.admit(created)
  const binding = bindingSchema.parse(await getAuthControl().beginPurposeCapability(cap, {
    purpose: 'bind_created_uoa_team', intentId: intent.intentId, intentFence: intent.intentFence,
  }))
  witnessed.delete(created)
  if (!profile || binding.organizationId !== input.organizationId) throw new TeamScopeError()
  return TeamRecordSchema.parse({ ...binding, ...profile, projectIds: [], viewerIsMember: true })
}
