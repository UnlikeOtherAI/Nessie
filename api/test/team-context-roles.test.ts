import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { resolveUoaTeamContext } from '../src/services/team-context.js'
import { identityFor, makeFake, team } from './support/team-context-fixture.js'
import { projectUoaRoles } from '../src/services/uoa-roles.js'

test('the first materializer still owns a team UOA sent no role for', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const roleless: ExternalAuthTeam = {
    activeOrgId: 'uoa-org-1',
    activeTeamId: 'ws-silent',
    teamIds: ['ws-silent'],
    teamRoles: {},
  }

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', roleless, "uoa-test-a@x.com"))

  assert.ok(ctx)
  assert.equal(state.teamMembers.find((m) => m.teamId === ctx!.teamId)?.role, 'owner')
})

test('the org_role claim decides the org membership at first login', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const asAdmin: ExternalAuthTeam = {
    ...team('ws-eng', 'member'),
    orgRole: 'admin',
  }

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', asAdmin, "uoa-test-a@x.com"))

  assert.ok(ctx)
  assert.equal(ctx!.orgRole, 'admin')
  assert.equal(
    state.orgMembers.find((m) => m.userId === ctx!.userId)?.role,
    'admin',
  )
})

test('with no org_role claim the FIRST materializer of a brand-new org owns it', async () => {
  const { client, state } = makeFake({})

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-eng'), "uoa-test-a@x.com"))

  assert.ok(ctx)
  // Mirror of the first-materializer team rule: somebody must be able to
  // administer the organization that was just created, and UOA sent no claim.
  assert.equal(ctx!.orgRole, 'owner')
  assert.equal(state.orgMembers.find((m) => m.userId === ctx!.userId)?.role, 'owner')
})

test('with no org_role claim a LATER joiner of an existing org defaults to member', async () => {
  const { client, state } = makeFake({})

  await resolveUoaTeamContext(client, identityFor('first@x.com', team('ws-eng'), "uoa-test-first@x.com"))
  const ctx = await resolveUoaTeamContext(client, identityFor('later@x.com', team('ws-eng'), "uoa-test-later@x.com"))

  assert.ok(ctx)
  assert.equal(ctx!.orgRole, 'member')
  assert.equal(state.orgMembers.find((m) => m.userId === ctx!.userId)?.role, 'member')
})

test('a verified org_role claim outranks the first-org-materializer rule', async () => {
  const { client, state } = makeFake({})
  const asMember: ExternalAuthTeam = {
    ...team('ws-eng', 'member'),
    orgRole: 'member',
  }

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', asMember, "uoa-test-a@x.com"))

  assert.ok(ctx)
  // First into a brand-new org, but UOA SAID member — the claim is complete.
  assert.equal(ctx!.orgRole, 'member')
  assert.equal(state.orgMembers.find((m) => m.userId === ctx!.userId)?.role, 'member')
})

test('a UOA promotion propagates at the next login', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const login = (orgRole: string, teamRole: string) =>
    resolveUoaTeamContext(client, identityFor('a@x.com', {
      ...team('ws-eng', teamRole),
      orgRole,
    }, 'uoa-sub-1'))

  const first = await login('member', 'member')
  const second = await login('admin', 'admin')

  assert.ok(first && second)
  assert.equal(second!.userId, first!.userId)
  assert.equal(second!.orgRole, 'admin')
  assert.equal(state.orgMembers.find((m) => m.userId === second!.userId)?.role, 'admin')
  assert.equal(
    state.teamMembers.find((m) => m.teamId === second!.teamId)?.role,
    'admin',
  )
  assert.equal(
    state.projectMembers.find((m) => m.projectId === second!.projectId)?.role,
    'admin',
  )
})

test('a UOA demotion propagates at the next login', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const login = (email: string, sub: string, orgRole: string, teamRole: string) =>
    resolveUoaTeamContext(client, identityFor(email, {
      ...team('ws-eng', teamRole),
      orgRole,
    }, sub))

  // Somebody else holds org ownership, so the last-owner floor is not in play.
  await login('boss@x.com', 'uoa-sub-boss', 'owner', 'owner')
  const first = await login('a@x.com', 'uoa-sub-1', 'admin', 'admin')
  const second = await login('a@x.com', 'uoa-sub-1', 'member', 'member')

  assert.ok(first && second)
  assert.equal(second!.userId, first!.userId)
  assert.equal(second!.orgRole, 'member')
  assert.equal(state.orgMembers.find((m) => m.userId === second!.userId)?.role, 'member')
  assert.equal(
    state.teamMembers.find(
      (m) => m.teamId === second!.teamId && m.userId === second!.userId,
    )?.role,
    'member',
  )
})

test('a UOA demotion of the LAST owner of a per-UOA-org Organization applies', async () => {
  const { client, state } = makeFake({})
  const login = (orgRole: string) =>
    resolveUoaTeamContext(client, identityFor('solo@x.com', {
      ...team('ws-eng', 'owner'),
      orgRole,
    }, 'uoa-sub-solo'))

  const first = await login('owner')
  // Organizations map 1:1 to UOA organisations, so the verified org_role claim
  // is a COMPLETE statement about this org's membership: the old shared-org
  // last-owner floor no longer applies — UOA demoting its only owner wins.
  const second = await login('member')

  assert.ok(first && second)
  assert.equal(second!.orgRole, 'member')
  assert.equal(state.orgMembers.find((m) => m.userId === second!.userId)?.role, 'member')
})

test('the last-owner floor survives only for a null-externalOrgId (legacy shared) org', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const userId = randomUUID()
  state.orgMembers.push({ organizationId: orgId, userId, role: 'owner' })
  const scaffold = { projectId: randomUUID(), teamId: randomUUID() }

  const projected = await projectUoaRoles(
    client as unknown as Parameters<typeof projectUoaRoles>[0],
    {
      claims: { orgRole: 'member', teamRole: null },
      organizationId: orgId,
      projectId: scaffold.projectId,
      teamId: scaffold.teamId,
      userId,
    },
  )

  // The seeded org carries no external org id — a per-UOA-org claim is not a
  // complete statement about who administers it, so its last active owner is
  // never demoted by the projection.
  assert.equal(projected.orgRole, 'owner')
  assert.equal(state.orgMembers.find((m) => m.userId === userId)?.role, 'owner')
})

test('a login with no UOA claims leaves an existing role untouched', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  const first = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', { ...team('ws-eng', 'admin'), orgRole: 'admin' }, 'uoa-sub-1'),
  )
  assert.ok(first)
  // A generic (non-UOA) OIDC login: no team claim at all. It scopes to
  // the legacy shared org and projects nothing — the UOA org's rows stay put.
  const again = await resolveUoaTeamContext(client, identityFor('a@x.com', undefined))

  assert.ok(again)
  assert.equal(again!.organizationId, orgId)
  assert.equal(
    state.orgMembers.find(
      (m) => m.userId === first!.userId && m.organizationId === first!.organizationId,
    )?.role,
    'admin',
  )
  assert.equal(
    state.teamMembers.find((m) => m.teamId === first!.teamId)?.role,
    'admin',
  )
})
