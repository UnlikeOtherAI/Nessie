import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  consumePreparedLiveTeamPeople,
  prepareLiveTeamPeopleWithNames,
  PreparedLiveTeamPeopleError,
} from '../src/prepared-live-team-people.js'
import type { LiveTeamPeoplePrisma } from '../src/live-team-people.js'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'

const localPrisma = () => {
  let boundTeam = false
  const db = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findMany: async () => [] },
    organizationPrincipal: { findMany: async () => [] },
    productAccountLink: { findUnique: async () => null },
    team: { findFirst: async () => ({ externalOrgId: boundTeam ? 'uoa-org' : null,
      externalTeamId: boundTeam ? 'uoa-team' : null,
      project: { organization: { externalOrgId: null } } }) },
    teamMember: { findMany: async (query: { where: { teamId: string }; select?: { userId?: boolean } }) =>
      query.select?.userId ? [{ userId: 'member' }] : [{
        role: 'member', user: { id: query.where.teamId === 'team' ? 'member' : 'other',
          displayName: 'Local Name', email: null, organizationMembers: [{ role: 'member' }] },
      }] },
    setBoundTeam: (value: boolean) => { boundTeam = value },
  } as unknown as LiveTeamPeoplePrisma & { organizationMember: unknown; setBoundTeam(value: boolean): void }
  return db
}

test('prepared exact-team roster is one-use, actor-bound and rechecks local membership after locks', async () => {
  const db = localPrisma()
  const receipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }, { uoaConfigured: false })
  const people = await consumePreparedLiveTeamPeople(db, receipt, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  })
  assert.deepEqual(people, [{ userId: 'member', displayName: 'Local Name', email: null, avatarImageUrl: null,
    orgRole: 'member', teamRole: 'member' }])
  await assert.rejects(consumePreparedLiveTeamPeople(db, receipt, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }), PreparedLiveTeamPeopleError)

  const otherReceipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }, { uoaConfigured: false })
  await assert.rejects(consumePreparedLiveTeamPeople(db, otherReceipt, {
    organizationId: 'org', teamId: 'other-team', userId: 'actor',
  }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'invalid')
})

test('prepared exact-team roster rejects a changed team binding on consumption', async () => {
  const db = localPrisma()
  const receipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }, { uoaConfigured: false })
  db.setBoundTeam(true)
  await assert.rejects(consumePreparedLiveTeamPeople(db, receipt, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'binding_changed')
})

const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const rosterSettings = {
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key).toString('base64'),
  UOA_CONFIG_JWT_KID: 'prepared-roster-test',
  UOA_CLIENT_SECRET: 'test-secret',
}
const uoaIdentity: UoaSessionIdentity = {
  organizationId: 'uoa-org', subject: 'actor-sub', teamId: 'active-other-team', tokenVersion: 5,
}
const uoaDeps: UoaRosterDeps = {
  fetchImpl: async () => new Response(JSON.stringify({ data: [
    { subject: 'actor-sub', status: 'ACTIVE', role: 'admin', orgRole: 'owner', displayName: 'Actor' },
    { subject: 'target-sub', status: 'ACTIVE', role: 'member', orgRole: 'member', displayName: 'Target' },
  ] }), { status: 200 }),
  resolveHost: async () => ['8.8.8.8'],
}

const boundPrisma = (targetOrgId = 'uoa-org') => {
  const state = {
    link: { status: 'linked', activeOrgId: 'uoa-org', activeTeamId: 'active-other-team',
      uoaSub: 'actor-sub', uoaTokenVersion: 5 },
    links: new Map<string, { status: string; activeOrgId: string; activeTeamId: string;
      uoaSub: string; uoaTokenVersion: number }>(),
    principals: [
      { userId: 'actor-user', uoaSub: 'actor-sub' },
      { userId: 'target-user', uoaSub: 'target-sub' },
    ],
  }
  const db = {
    organization: { findUnique: async (query: { where: { id: string } }) => ({
      externalOrgId: query.where.id === 'source-local-org' ? 'uoa-org' : targetOrgId,
    }) },
    organizationMember: { findMany: async () => [] },
    organizationPrincipal: { findMany: async (query: {
      where: { uoaSub?: { in: string[] }; userId?: { in: string[] } }
    }) => state.principals.filter(({ userId, uoaSub }) => query.where.uoaSub
        ? query.where.uoaSub.in.includes(uoaSub)
        : query.where.userId?.in.includes(userId)) },
    productAccountLink: { findUnique: async (query: {
      where: { organizationId_userId_productSlug: { organizationId: string } }
    }) => ({ ...(state.links.get(query.where.organizationId_userId_productSlug.organizationId) ?? state.link) }) },
    team: { findFirst: async () => ({ externalOrgId: targetOrgId, externalTeamId: 'target-team',
      project: { organization: { externalOrgId: targetOrgId } } }) },
    teamMember: { findMany: async () => [] },
    state,
  } as unknown as LiveTeamPeoplePrisma & { organizationMember: unknown; state: typeof state }
  return db
}

const withRosterSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(rosterSettings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, rosterSettings)
  try { await run() } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

test('bound prepared roster allows the target team when active team differs and rechecks link epoch', async () => {
  await withRosterSettings(async () => {
    const db = boundPrisma()
    const mutableIdentity = { ...uoaIdentity }
    const receipt = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: mutableIdentity,
    }, uoaDeps)
    mutableIdentity.subject = 'mutated-after-prepare'
    const people = await consumePreparedLiveTeamPeople(db, receipt, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    })
    assert.deepEqual(people.map(({ userId }) => userId), ['actor-user', 'target-user'])

    const changedEpoch = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    }, uoaDeps)
    db.state.link.uoaTokenVersion = 6
    await assert.rejects(consumePreparedLiveTeamPeople(db, changedEpoch, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'identity_changed')
  })
})

test('bound prepared roster tolerates last-seen active-org/team changes in another session family', async () => {
  await withRosterSettings(async () => {
    const db = boundPrisma()
    const receipt = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    }, uoaDeps)

    // Another family may update these UI hints while this request waits for its transaction lock.
    db.state.link.activeOrgId = 'another-family-org'
    db.state.link.activeTeamId = 'another-family-team'
    const people = await consumePreparedLiveTeamPeople(db, receipt, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    })

    assert.deepEqual(people.map(({ userId }) => userId), ['actor-user', 'target-user'])
  })
})

test('bound prepared roster accepts only the exact validated previous-to-next refresh transition', async () => {
  await withRosterSettings(async () => {
    const db = boundPrisma('uoa-org-next')
    const previous = { ...uoaIdentity, teamId: 'previous-team', tokenVersion: 4 }
    const next = { ...uoaIdentity, organizationId: 'uoa-org-next', teamId: 'next-active-team', tokenVersion: 5 }
    db.state.links.set('source-local-org', { status: 'linked', activeOrgId: previous.organizationId,
      activeTeamId: previous.teamId, uoaSub: previous.subject, uoaTokenVersion: previous.tokenVersion })
    db.state.links.set('local-org', { status: 'linked', activeOrgId: next.organizationId,
      activeTeamId: next.teamId, uoaSub: next.subject, uoaTokenVersion: next.tokenVersion })
    const identityTransition = { from: previous, fromOrganizationId: 'source-local-org', to: next }
    const receipt = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user',
      uoaIdentity: next, identityTransition,
    }, uoaDeps)
    const people = await consumePreparedLiveTeamPeople(db, receipt, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user',
      uoaIdentity: next, identityTransition,
    })
    assert.deepEqual(people.map(({ userId }) => userId), ['actor-user', 'target-user'])

    const invalidTransition = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user',
      uoaIdentity: next, identityTransition,
    }, uoaDeps)
    db.state.links.get('source-local-org')!.uoaTokenVersion = 5
    await assert.rejects(consumePreparedLiveTeamPeople(db, invalidTransition, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user',
      uoaIdentity: next, identityTransition,
    }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'identity_changed')
  })
})

test('bound prepared roster rejects revoked or remapped actor links at consumption', async () => {
  await withRosterSettings(async () => {
    for (const changed of [
      { status: 'revoked' },
      { uoaSub: 'other-subject' },
    ]) {
      const db = boundPrisma()
      const receipt = await prepareLiveTeamPeopleWithNames(db, {
        organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
      }, uoaDeps)
      Object.assign(db.state.link, changed)
      await assert.rejects(consumePreparedLiveTeamPeople(db, receipt, {
        organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
      }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'identity_changed')
    }
  })
})

test('bound prepared roster refuses wrong actor/identity and filters a remapped recipient principal', async () => {
  await withRosterSettings(async () => {
    const db = boundPrisma()
    const wrongActor = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    }, uoaDeps)
    await assert.rejects(consumePreparedLiveTeamPeople(db, wrongActor, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'other-user', uoaIdentity: { ...uoaIdentity },
    }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'invalid')

    const remapped = await prepareLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    }, uoaDeps)
    db.state.principals[1]!.uoaSub = 'different-subject'
    const current = await consumePreparedLiveTeamPeople(db, remapped, {
      organizationId: 'local-org', teamId: 'local-team', userId: 'actor-user', uoaIdentity: { ...uoaIdentity },
    })
    assert.deepEqual(current.map(({ userId }) => userId), ['actor-user'])
  })
})

test('prepared team roster expires after its one-second transaction handoff window', async () => {
  const db = localPrisma()
  const receipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  })
  const originalNow = Date.now
  const issuedAt = originalNow()
  try {
    Date.now = () => issuedAt + 1_001
    await assert.rejects(consumePreparedLiveTeamPeople(db, receipt, {
      organizationId: 'org', teamId: 'team', userId: 'actor',
    }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'invalid')
  } finally {
    Date.now = originalNow
  }
})
