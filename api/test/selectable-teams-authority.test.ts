import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'
import { UoaRosterRejectedError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { loadSelectableTeams } from '../src/services/selectable-teams.js'
import { externalOrgId, externalTeamId, organizationId, teamId, withUoaEnv } from './uoa-team-members-fixture.js'

const identity = { subject: 'usr_ada', organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 7 }
const fixture = (wide: boolean) => ({
  organization: { findUnique: async () => ({ externalOrgId }) },
  team: { findMany: async ({ where }: { where: unknown }) => {
    assert.deepEqual(where, { organizationWide: true, systemManaged: false, project: { organizationId } })
    return wide ? [{ id: teamId, externalTeamId: 'team_org_wide', organizationWide: true,
      name: 'Stale mirrored team name' }] : []
  } },
}) as unknown as PrismaClient

test('zero supplemental teams require no irrelevant provider assertion or config', async () => {
  assert.deepEqual(await loadSelectableTeams(fixture(false), { organizationId, userId: 'local-ref', identity }), [])
})

test('a real organization-wide doorway uses original current proof and live name, never the mirror', async () => {
  await withUoaEnv(async () => {
    let status = 200
    let reads = 0
    const deps = { resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async (url: URL, init: RequestInit) => {
        reads += 1
        assert.equal(url.pathname, `/org/organisations/${externalOrgId}/teams/team_org_wide`)
        const assertion = new Headers(init.headers).get('x-uoa-subject-assertion')
        assert.ok(assertion)
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.sub, identity.subject)
        assert.equal(claims.tv, identity.tokenVersion)
        assert.deepEqual(claims.active, { orgId: externalOrgId, teamId: externalTeamId },
          'the directory must not manufacture a credential for the wide target team')
        return new Response(JSON.stringify(status === 200
          ? { id: 'team_org_wide', orgId: externalOrgId, name: 'Current shared team' }
          : { code: status === 403 ? 'TOKEN_REVOKED' : 'UPSTREAM_UNAVAILABLE' }),
        { status, headers: { 'content-type': 'application/json' } })
      }) as PinnedFetch }
    const input = { organizationId, userId: 'local-ref', identity }
    const directory = await loadSelectableTeams(fixture(true), input, deps)
    assert.deepEqual(directory, [{ organizationId, teamId, teamName: 'Current shared team', organizationWide: true }])
    assert.equal(JSON.stringify(directory).includes('Stale mirrored'), false)
    assert.equal(Object.hasOwn(directory[0]!, 'projectId'), false)
    status = 403
    await assert.rejects(loadSelectableTeams(fixture(true), input, deps), UoaRosterRejectedError)
    status = 503
    await assert.rejects(loadSelectableTeams(fixture(true), input, deps), UoaRosterUnavailableError)
    assert.equal(reads, 3, 'a prior live name cannot suppress revocation or outage rechecks')
  })
})
