import test from 'node:test'
import assert from 'node:assert/strict'
import type { RouteDeps } from '../src/routes/types.js'
import { themePermissions } from '../src/services/custom-theme-access.js'
import { actorContextFor, externalOrgId, externalTeamId, json, rosterDeps, withUoaEnv } from './uoa-organization-members-fixture.js'

test('UOA live roles authorize exact team; stale local owner role has no authority', async () => withUoaEnv(async () => {
  const deps = { prisma: {
    organization: { findUniqueOrThrow: async () => ({ externalOrgId }) },
    team: { findFirst: async () => ({ externalTeamId }) },
    organizationMember: { findFirst: () => assert.fail('Bound role cannot read local membership') },
  } } as unknown as RouteDeps
  const actor = actorContextFor(['owner'])
  for (const [orgRole, teamRole, expectedOrg, expectedTeam] of [
    ['member', 'member', false, false], ['member', 'admin', false, true],
    ['admin', 'member', true, true], ['owner', 'member', true, true],
  ] as const) {
    const calls: Parameters<typeof rosterDeps>[0] = []
    const upstream = rosterDeps(calls, () => json({}), orgRole)
    upstream.fetchImpl = (async (url, init) => {
      assert.ok(new Headers(init?.headers as HeadersInit).has('x-uoa-subject-assertion'))
      if (new URL(String(url)).pathname.endsWith(`/teams/${externalTeamId}`)) return json({
        id: externalTeamId, orgId: externalOrgId, name: 'Current team',
      })
      return json({ ok: true, org: { org_id: externalOrgId,
        org_role: orgRole, team_roles: { [externalTeamId]: teamRole } } })
    }) as typeof upstream.fetchImpl
    const access = await themePermissions(deps, actor, upstream)
    assert.equal(access.canManageOrganization, expectedOrg)
    assert.equal(access.canManageTeam, expectedTeam)
    assert.ok(calls.every((call) => !!call.subjectAssertion))
  }
}))
