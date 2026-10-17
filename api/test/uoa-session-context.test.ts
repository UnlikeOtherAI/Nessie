import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearUoaTeamDirectoryCache,
  readUoaTeamDirectory,
} from '../src/services/uoa-directory-cache.js'
import {
  advanceUoaLocalSessionBindingInTransaction,
  UoaLocalSessionBindingError,
} from '../src/services/uoa-session-context.js'

import {
  advanceContext,
  FakeBindingPrisma,
  IDENTITY,
  preparedRoster,
  resolveContext,
  USER_ID,
  withUoaRosterEnvironment,
} from './support/uoa-session-context-fixture.js'

test('resolves the exact UOA-bound Nessie team and live role', async () => {
  const fake = new FakeBindingPrisma()

  assert.deepEqual(
    await resolveContext(fake),
    {
      organizationId: '00000000-0000-4000-8000-000000000040',
      projectId: '00000000-0000-4000-8000-000000000030',
      role: 'owner',
      teamId: '00000000-0000-4000-8000-000000000020',
    },
  )
})

test('keeps another team family valid when account-link last-seen metadata changes', async () => {
  const fake = new FakeBindingPrisma()
  fake.link.activeOrgId = 'last-seen-other-org'
  fake.link.activeTeamId = 'last-seen-other-team'

  const context = await resolveContext(fake)

  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
})

test('rejects first-membership fallback and stable-link epoch drift', async () => {
  const missingTeam = new FakeBindingPrisma()
  missingTeam.teamAvailable = false
  await assert.rejects(
    resolveContext(missingTeam),
    UoaLocalSessionBindingError,
  )

  const staleLink = new FakeBindingPrisma()
  staleLink.link.uoaTokenVersion = 6
  await assert.rejects(
    resolveContext(staleLink),
    UoaLocalSessionBindingError,
  )
})

test('advances every exact first-party link to the same monotonic epoch', async () => {
  const fake = new FakeBindingPrisma()
  const nextIdentity = { ...IDENTITY, tokenVersion: 8 }

  const context = await advanceContext(fake, {
    nextIdentity,
    previousIdentity: IDENTITY,
    userId: USER_ID,
  })

  assert.equal(fake.link.uoaTokenVersion, 8)
  assert.deepEqual(fake.siblingLinks.map((link) => link.uoaTokenVersion), [8, 8])
  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
  assert.deepEqual(
    await resolveContext(fake, nextIdentity),
    context,
  )
})

test('binding refresh accepts the already-current UOA epoch', async () => {
  const fake = new FakeBindingPrisma()
  fake.link.uoaTokenVersion = 8
  const alreadyCurrent = { ...IDENTITY, tokenVersion: 8 }
  const context = await advanceContext(fake, {
    nextIdentity: alreadyCurrent,
    previousIdentity: alreadyCurrent,
    userId: USER_ID,
  })

  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
})

// Estate rule: a successor proving the same subject and a non-regressed epoch
// is ADOPTED even when it names a different team, because a drift is how
// a committed switch (or a UOA-side team change) surfaces on the next
// refresh. Refusing made a successful switch look like a logout.
test('an ordinary refresh adopts a successor that drifted to another team', async () => {
  const fake = new FakeBindingPrisma()
  const nextIdentity = {
    ...IDENTITY,
    organizationId: 'uoa-org-drifted',
    teamId: 'uoa-team-drifted',
    tokenVersion: 8,
  }
  fake.expectedOrganizationId = nextIdentity.organizationId
  fake.expectedTeamId = nextIdentity.teamId

  const context = await withUoaRosterEnvironment(async () =>
    advanceUoaLocalSessionBindingInTransaction(
      fake.asClient() as never,
      { nextIdentity, previousIdentity: IDENTITY, userId: USER_ID,
        preparedBindingRoster: await preparedRoster(fake, nextIdentity) },
      fake.rosterDeps,
    ))

  // The local binding is re-derived from the successor's own team and the
  // last-seen metadata follows it.
  assert.equal(fake.link.uoaTokenVersion, 8)
  assert.equal(fake.link.activeOrgId, nextIdentity.organizationId)
  assert.equal(fake.link.activeTeamId, nextIdentity.teamId)
  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
})

test('an adopted team that maps to no local team still fails closed', async () => {
  const fake = new FakeBindingPrisma()
  const nextIdentity = {
    ...IDENTITY,
    organizationId: 'uoa-org-unmapped',
    teamId: 'uoa-team-unmapped',
    tokenVersion: 8,
  }
  fake.expectedOrganizationId = nextIdentity.organizationId
  fake.expectedTeamId = nextIdentity.teamId
  fake.teamAvailable = false

  await withUoaRosterEnvironment(async () => assert.rejects(async () => {
    const preparedBindingRoster = await preparedRoster(fake, nextIdentity)
    await advanceUoaLocalSessionBindingInTransaction(
      fake.asClient() as never,
      { nextIdentity, previousIdentity: IDENTITY, userId: USER_ID, preparedBindingRoster },
      fake.rosterDeps,
    )
  }, UoaLocalSessionBindingError))
})

// The two checks that actually prove identity stay strictly enforced: a
// changed subject or a regressed authentication epoch is never adopted.
test('a changed subject or a regressed epoch is still refused', async () => {
  const changedSubject = new FakeBindingPrisma()
  await assert.rejects(
    advanceContext(changedSubject, {
      nextIdentity: { ...IDENTITY, subject: 'someone-else', tokenVersion: 8 },
      previousIdentity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
  assert.equal(changedSubject.link.uoaTokenVersion, IDENTITY.tokenVersion)

  const regressedEpoch = new FakeBindingPrisma()
  await assert.rejects(
    advanceContext(regressedEpoch, {
      nextIdentity: { ...IDENTITY, tokenVersion: 6 },
      previousIdentity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
  assert.equal(regressedEpoch.link.uoaTokenVersion, IDENTITY.tokenVersion)

  // A drift carrying either violation is refused for that reason, never
  // adopted because the team check is gone.
  const both = new FakeBindingPrisma()
  both.expectedOrganizationId = 'uoa-org-drifted'
  both.expectedTeamId = 'uoa-team-drifted'
  await assert.rejects(
    advanceContext(both, {
      nextIdentity: {
        organizationId: 'uoa-org-drifted',
        subject: 'someone-else',
        teamId: 'uoa-team-drifted',
        tokenVersion: 8,
      },
      previousIdentity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
  assert.equal(both.link.uoaTokenVersion, IDENTITY.tokenVersion)
})

test('a rotation caches the refreshed directory and never persists it', async () => {
  clearUoaTeamDirectoryCache()
  const fake = new FakeBindingPrisma()
  const teamDirectory = {
    entries: [{
      organizationId: IDENTITY.organizationId,
      teamId: IDENTITY.teamId,
      label: 'Fresh team',
    }],
    pendingInvites: [],
  }

  await advanceContext(fake, {
    nextIdentity: IDENTITY,
    previousIdentity: IDENTITY,
    userId: USER_ID,
    teamDirectory,
  })

  assert.deepEqual(readUoaTeamDirectory(USER_ID), teamDirectory)
  assert.deepEqual(fake.link.metadata, { retained: 'value' })
  assert.deepEqual(
    fake.siblingLinks.map((link) => link.metadata),
    [{ retained: 'sibling-one' }, { retained: 'sibling-two' }],
  )
  clearUoaTeamDirectoryCache()
})

test('a refresh uses the live UOA role and does not rewrite bound membership projections', async () => {
  const fake = new FakeBindingPrisma()
  fake.liveOrgRole = 'member'

  const context = await advanceContext(fake, {
    nextIdentity: { ...IDENTITY, tokenVersion: 8 },
    previousIdentity: IDENTITY,
    userId: USER_ID,
    team: {
      activeOrgId: IDENTITY.organizationId,
      activeTeamId: IDENTITY.teamId,
      orgRole: 'owner',
      teamIds: [IDENTITY.teamId],
      teamRoles: { [IDENTITY.teamId]: 'admin' },
    },
  })

  assert.equal(context.role, 'member')
  assert.equal(fake.orgRole, 'owner')
  assert.equal(fake.projectRole, 'member')
  assert.equal(fake.teamRole, 'member')
})

test('a refresh cannot recover role from a stale claim when live membership is absent', async () => {
  const fake = new FakeBindingPrisma()
  fake.liveOrgRole = null

  await assert.rejects(advanceContext(fake, {
    nextIdentity: { ...IDENTITY, tokenVersion: 8 },
    previousIdentity: IDENTITY,
    userId: USER_ID,
    team: {
      activeOrgId: IDENTITY.organizationId,
      activeTeamId: IDENTITY.teamId,
      orgRole: 'owner',
      teamIds: [IDENTITY.teamId],
      teamRoles: {},
    },
  }), UoaLocalSessionBindingError)
  assert.equal(fake.link.uoaTokenVersion, IDENTITY.tokenVersion)
})
