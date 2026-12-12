import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { createUoaOrgMeRequestScope, retireUoaOrgMeRequestScope } from '@nessie/runtime'
import { readUoaOrganizationRoleContext } from '@nessie/team-admin'

import { registerTeamDirectoryRoutes } from '../src/routes/team-directory.js'
import { attachRequestUoaRead } from '../src/services/request-uoa-read.js'
import {
  actorContextFor,
  externalOrgId,
  json,
  organizationId,
  rosterDeps,
  teamId as designId,
  withUoaEnv,
  type StubCall,
} from './uoa-team-members-fixture.js'

/**
 * `GET /api/v1/identity/teams` on a UOA-bound organisation runs on every shell boot, so it
 * must cost no more than the `/org/me` its admission already read:
 *
 * - the route reads `/org/me` through the request's scope, so admission and
 *   the directory share one answer;
 * - the names come from that answer's `team_directory`, and a team is read on
 *   its own only when the directory does not name it;
 * - which teams are listed is still the live `teams` list, never the directory;
 * - the selected team's roster count is read only when `?memberCounts=true`
 *   asks for it, as Admin › Teams does.
 */

const SALES_ID = '00000000-0000-4000-8000-0000000000c2'
const GHOST_ID = '00000000-0000-4000-8000-0000000000c5'

const rows = [
  { id: designId, externalTeamId: 'team_design' },
  { id: SALES_ID, externalTeamId: 'team_sales' },
  // Bound locally and named by the directory, but not in the live `teams` list.
  { id: GHOST_ID, externalTeamId: 'team_ghost' },
].map((row, index) => ({
  ...row, name: null, externalOrgId, projectId: '00000000-0000-4000-8000-000000000002',
  callProvider: 'jitsi', organizationWide: false, createdAt: new Date(index * 1000), members: [], projects: [],
}))

const prisma = {
  organization: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === organizationId ? { externalOrgId } : null,
  },
  team: {
    findMany: async ({ where }: { where: { externalTeamId?: { in: string[] } } }) =>
      rows.filter((row) => !where.externalTeamId || where.externalTeamId.in.includes(row.externalTeamId)),
  },
} as unknown as PrismaClient

type Directory = Array<{ teamId: string; orgId: string; name: string }>

const provider = (calls: StubCall[], directory: Directory) => rosterDeps(calls, (call) => {
  const path = new URL(call.url).pathname
  if (path === '/org/me') {
    return json({ ok: true, org: { org_id: externalOrgId, org_role: 'member',
      teams: ['team_design', 'team_sales'], team_roles: { team_design: 'member', team_sales: 'member' },
      team_directory: directory } })
  }
  if (path === `/org/organisations/${externalOrgId}/teams/team_sales`) {
    return json({ id: 'team_sales', orgId: externalOrgId, name: 'Sales (read alone)' })
  }
  if (path === `/org/organisations/${externalOrgId}/teams/team_design/members`) {
    return json({ data: [], total: 3, meta: { hasMore: true, nextCursor: 'next', prevCursor: null },
      permissions: {} })
  }
  return json({ error: 'NOT_FOUND' }, 404)
})

const FULL_DIRECTORY: Directory = [
  { teamId: 'team_design', orgId: externalOrgId, name: 'Design' },
  { teamId: 'team_sales', orgId: externalOrgId, name: 'Sales' },
  { teamId: 'team_ghost', orgId: externalOrgId, name: 'Ghost' },
  { teamId: 'team_far', orgId: 'org_other', name: 'Elsewhere' },
]

type DirectoryRow = { id: string; name: string; memberCount: number | null }

/**
 * One admitted request: admission reads `/org/me` into the request's scope
 * first, as `request-admission.ts` does on a cold GET, then the route runs.
 * Returns the calls the route alone made.
 */
const request = async (directory: Directory, url: string) => {
  const calls: StubCall[] = []
  const transport = provider(calls, directory)
  const actor = actorContextFor(['member'])
  const scope = createUoaOrgMeRequestScope()
  attachRequestUoaRead(actor, scope)
  await readUoaOrganizationRoleContext(externalOrgId, actor.actionContext.uoaIdentity,
    { ...transport, uoaReadScope: scope })
  const admitted = calls.length
  const app = Fastify({ logger: false })
  registerTeamDirectoryRoutes(app, {
    prisma, requireActorContext: () => actor, requireOrgAdmin: () => true,
    uoaAssuranceResolver: transport.assuranceResolver,
  } as unknown as Parameters<typeof registerTeamDirectoryRoutes>[1], transport)
  try {
    const response = await app.inject({ method: 'GET', url })
    const paths = calls.slice(admitted).map((call) => new URL(call.url).pathname)
    return { admitted, calls: calls.slice(admitted), paths, response }
  } finally {
    retireUoaOrgMeRequestScope(scope)
    await app.close()
  }
}

test('the boot read costs admission’s one /org/me and nothing else', async () => {
  await withUoaEnv(async () => {
    const { admitted, paths, response } = await request(FULL_DIRECTORY, '/api/v1/identity/teams')
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(admitted, 1)
    assert.deepEqual(paths, [], 'no second /org/me, no team read, no roster read')
    const teams = (response.json() as { data: DirectoryRow[] }).data
    assert.deepEqual(teams.map(({ id, name, memberCount }) => ({ id, name, memberCount })), [
      { id: designId, name: 'Design', memberCount: null },
      { id: SALES_ID, name: 'Sales', memberCount: null },
    ], 'the directory names teams; only the live list decides which')
  })
})

test('a listed team the directory does not name is read on its own', async () => {
  await withUoaEnv(async () => {
    const { calls, paths, response } = await request(FULL_DIRECTORY.filter((row) => row.teamId !== 'team_sales'),
      '/api/v1/identity/teams')
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(paths, [`/org/organisations/${externalOrgId}/teams/team_sales`])
    assert.ok(calls.every((call) => call.subjectAssertion), 'the fallback acts as the caller')
    assert.deepEqual((response.json() as { data: DirectoryRow[] }).data.map((team) => team.name),
      ['Design', 'Sales (read alone)'])
  })
})

test('Admin › Teams asks for the selected team’s count, and only that costs a roster read', async () => {
  await withUoaEnv(async () => {
    const { calls, paths, response } = await request(FULL_DIRECTORY, '/api/v1/identity/teams?memberCounts=true')
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(paths, [`/org/organisations/${externalOrgId}/teams/team_design/members`])
    assert.equal(new URL(calls[0]!.url).searchParams.get('limit'), '1')
    const teams = (response.json() as { data: DirectoryRow[] }).data
    assert.deepEqual(teams.map(({ name, memberCount }) => ({ name, memberCount })), [
      { name: 'Design', memberCount: 3 },
      { name: 'Sales', memberCount: null },
    ])
  })
})

test('memberCounts takes only true', async () => {
  await withUoaEnv(async () => {
    const { paths, response } = await request(FULL_DIRECTORY, '/api/v1/identity/teams?memberCounts=yes')
    assert.equal(response.statusCode, 400)
    assert.deepEqual(paths, [])
  })
})
