import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { isModelLevelAdmin } from '../src/model-level-access.js'

const actor = (teamRole: string | null, organizationRole = 'member'): AuthorizedActionContext => ({
  actor: { actorId: 'person', actorType: 'user', roles: [organizationRole] },
  tenant: { organizationId: 'organisation', teamId: 'team' },
  actionContext: {
    requestId: 'model-level-authority',
    uoaIdentity: { subject: 'subject', organizationId: 'uoa-org', tokenVersion: 1 },
    uoaTeamRoles: teamRole ? { 'uoa-team': teamRole } : {},
  },
})

const fixture = (bound: boolean, localRole = 'admin') => {
  let localReads = 0
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: bound ? 'uoa-org' : null }) },
    team: { findFirst: async () => ({ externalTeamId: 'uoa-team' }) },
    organizationMember: { findFirst: async () => { localReads += 1; return { role: localRole } } },
    teamMember: { findFirst: async () => { localReads += 1; return { role: localRole } } },
  } as unknown as PrismaClient
  const check = (sourceActor?: AuthorizedActionContext, isOrganizationAdmin?: boolean) => isModelLevelAdmin(prisma, {
    organizationId: 'organisation', teamId: 'team', userId: 'person',
    sourceActor, ...(isOrganizationAdmin === undefined ? {} : { isOrganizationAdmin }),
  })
  return { check, localReads: () => localReads }
}

test('UOA level access admits the current team admin without a local membership copy', async () => {
  const f = fixture(true, 'member')
  assert.equal(await f.check(actor('admin')), true)
  assert.equal(await f.check(actor('owner')), true)
  assert.equal(f.localReads(), 0)
})

test('a stale local admin cannot override a UOA downgrade, missing role or another team', async () => {
  const f = fixture(true)
  assert.equal(await f.check(actor('member')), false)
  assert.equal(await f.check(actor(null)), false)
  const otherTeam = actor(null)
  otherTeam.actionContext.uoaTeamRoles = { 'another-team': 'admin' }
  assert.equal(await f.check(otherTeam), false)
  assert.equal(await f.check(actor('member'), true), false)
  assert.equal(f.localReads(), 0)
})

test('bound access needs the admitted person and organisation, never a platform flag or local fallback', async () => {
  const f = fixture(true)
  assert.equal(await f.check(), false)
  const foreign = actor('admin')
  foreign.tenant.organizationId = 'another-organisation'
  assert.equal(await f.check(foreign), false)
  const otherPerson = actor('admin')
  otherPerson.actor.actorId = 'another-person'
  assert.equal(await f.check(otherPerson), false)
  assert.equal(await f.check(actor(null, 'owner')), true)
  assert.equal(await f.check(actor(null, 'admin')), true)
  assert.equal(f.localReads(), 0)
})

test('local installs retain their own membership authority', async () => {
  assert.equal(await fixture(false).check(), true)
  assert.equal(await fixture(false, 'member').check(undefined, false), false)
  assert.equal(await fixture(false, 'owner').check(undefined, false), true)
})
