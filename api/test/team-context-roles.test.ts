import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { projectUoaRoles } from '../src/services/uoa-roles.js'
import { resolveUoaTeamContext } from '../src/services/team-context.js'
import type { ExternalAuthTeam } from '../src/services/identity-display.js'
import { makeFake, identityFor, team } from './team-context-fixtures.js'

// --- UOA is the authority for org/team roles (gap analysis, phase 4) ---------

test('a missing UOA team role defaults to member without a local projection', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const roleless: ExternalAuthTeam = {
    activeOrgId: 'uoa-org-1',
    activeTeamId: 'ws-silent',
    teamIds: ['ws-silent'],
    teamRoles: {},
  }

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', roleless))

  assert.ok(ctx)
  assert.equal(state.teamMembers.length, 0)
})

test('the org_role claim determines current token scope without a local membership', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const asAdmin: ExternalAuthTeam = {
    ...team('ws-eng', 'member'),
    orgRole: 'admin',
  }

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', asAdmin))

  assert.ok(ctx)
  assert.equal(ctx!.orgRole, 'admin')
  assert.equal(state.orgMembers.length, 0)
})

test('with no org_role claim the first materializer defaults to member', async () => {
  const { client, state } = makeFake({})

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-eng')))

  assert.ok(ctx)
  assert.equal(ctx!.orgRole, 'member')
  assert.equal(state.orgMembers.length, 0)
})

test('with no org_role claim a LATER joiner of an existing org defaults to member', async () => {
  const { client, state } = makeFake({})

  await resolveUoaTeamContext(client, identityFor('first@x.com', team('ws-eng')))
  const ctx = await resolveUoaTeamContext(client, identityFor('later@x.com', team('ws-eng')))

  assert.ok(ctx)
  assert.equal(ctx!.orgRole, 'member')
  assert.equal(state.orgMembers.length, 0)
})

test('a verified org_role claim outranks the first-org-materializer rule', async () => {
  const { client, state } = makeFake({})
  const asMember: ExternalAuthTeam = {
    ...team('ws-eng', 'member'),
    orgRole: 'member',
  }

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', asMember))

  assert.ok(ctx)
  // First into a brand-new org, but UOA SAID member — the claim is complete.
  assert.equal(ctx!.orgRole, 'member')
  assert.equal(state.orgMembers.length, 0)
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
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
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
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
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
  assert.equal(state.orgMembers.length, 0)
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

test('a generic local login does not inherit roles from an earlier UOA login', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  const first = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', { ...team('ws-eng', 'admin'), orgRole: 'admin' }, 'uoa-sub-1'),
  )
  assert.ok(first)
  assert.notEqual(first!.organizationId, orgId)
  assert.equal(
    state.orgs.find((organization) => organization.id === first!.organizationId)?.externalOrgId,
    'uoa-org-1',
  )
  // A generic (non-UOA) login scopes to the legacy shared org. It creates
  // local membership with member standing; the earlier UOA admin claim is
  // never copied into that unbound organization.
  const again = await resolveUoaTeamContext(client, identityFor('a@x.com', undefined))

  assert.ok(again)
  assert.equal(again!.organizationId, orgId)
  assert.equal(
    state.orgMembers.filter((member) => member.organizationId === first!.organizationId).length,
    0,
  )
  assert.equal(
    state.teamMembers.filter((member) =>
      state.teams.find((teamRow) => teamRow.id === member.teamId)?.externalOrgId === 'uoa-org-1'
    ).length,
    0,
  )
  const localOrgMembers = state.orgMembers.filter((member) => member.organizationId === orgId)
  assert.equal(localOrgMembers.length, 1)
  assert.equal(localOrgMembers[0]?.role, 'member')
  const localTeamMembers = state.teamMembers.filter((member) => member.teamId === state.teams[0]?.id)
  assert.equal(localTeamMembers.length, 1)
  assert.equal(localTeamMembers[0]?.role, 'member')
})
