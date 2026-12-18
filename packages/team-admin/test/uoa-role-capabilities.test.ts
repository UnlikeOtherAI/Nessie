import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import type { PinnedFetch } from '@nessie/runtime'

import {
  readUoaOrganizationRoleContext,
  readUoaSystemAdminCapability,
  uoaRoleHoldsCapability,
} from '../src/uoa-role-capabilities.js'
import { UoaRosterIdentityError, UoaRosterRejectedError } from '../src/uoa-org-roster.js'

const privateKeyPem = String(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }),
)

const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnv)
  try {
    await run()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const identity = { organizationId: 'org_acme', subject: 'alice', teamId: 'team_one', tokenVersion: 1 }

test('the shared resolver keeps owner structural and unknown roles fail closed', () => {
  const grants = { org: { administrator: ['nessie.organisation.manage'] } }

  assert.equal(uoaRoleHoldsCapability(grants, 'org', 'owner', 'nessie.organisation.manage'), true)
  assert.equal(uoaRoleHoldsCapability(grants, 'org', 'administrator', 'nessie.organisation.manage'), true)
  assert.equal(uoaRoleHoldsCapability(grants, 'org', 'member', 'nessie.organisation.manage'), false)
  assert.equal(uoaRoleHoldsCapability(grants, 'org', 'unrecognised', 'nessie.organisation.manage'), false)
})

test('the live UOA context must name the exact requested organisation', async () => {
  await withUoaEnv(async () => {
    const calls: URL[] = []
    const deps = {
      fetchImpl: (async (url: URL) => {
        calls.push(url)
        return json({ ok: true, org: { org_id: 'org_acme', org_role: 'administrator' } })
      }) as PinnedFetch,
      resolveHost: async () => ['93.184.216.34'],
    }

    const context = await readUoaOrganizationRoleContext('org_acme', identity, deps)
    assert.deepEqual(context, { organizationId: 'org_acme', role: 'administrator', teamRoles: {}, teamNames: {} })
    assert.equal(calls[0]?.pathname, '/org/me')
  })
})

test('team names come from this organisation’s directory rows only', async () => {
  await withUoaEnv(async () => {
    const context = await readUoaOrganizationRoleContext('org_acme', identity, {
      fetchImpl: (async () => json({ org: { org_id: 'org_acme', org_role: 'member', teams: ['team_one'],
        team_roles: { team_one: 'member' },
        team_directory: [
          { teamId: 'team_one', orgId: 'org_acme', name: 'Design' },
          { teamId: 'team_far', orgId: 'org_other', name: 'Elsewhere' },
          { teamId: 'team_two', orgId: 'org_acme', name: '  ' },
          'not a row',
        ] } })) as PinnedFetch,
      resolveHost: async () => ['93.184.216.34'],
    })
    assert.deepEqual(context.teamNames, { team_one: 'Design' })
    // The directory names; it never adds a team the live list does not hold.
    assert.deepEqual(context.teamIds, ['team_one'])
  })
})

test('only the live explicit team list supplies membership, including an empty list', async () => {
  await withUoaEnv(async () => {
    const teamRoles = { team_one: 'member', team_other: 'admin' }
    for (const [teams, expectedIds, expectedRoles] of [
      [['team_one'], ['team_one'], { team_one: 'member' }],
      [[], [], {}],
      [undefined, undefined, teamRoles],
      [['team_one', 7], undefined, teamRoles],
    ] as const) {
      const context = await readUoaOrganizationRoleContext('org_acme', identity, {
        fetchImpl: (async () => json({ org: { org_id: 'org_acme', org_role: 'owner',
          teams, team_roles: teamRoles } })) as PinnedFetch,
        resolveHost: async () => ['93.184.216.34'],
      })
      assert.deepEqual(context.teamIds, expectedIds)
      assert.deepEqual(context.teamRoles, expectedRoles)
    }
  })
})

test('a team is membership only when the role in that exact team is a full one', async () => {
  await withUoaEnv(async () => {
    const context = await readUoaOrganizationRoleContext('org_acme', identity, {
      fetchImpl: (async () => json({ org: { org_id: 'org_acme', org_role: 'member',
        teams: ['team_one', 'team_guest', 'team_unroled', 'team_odd'],
        team_roles: { team_one: 'member', team_guest: 'guest', team_odd: 'auditor' } } })) as PinnedFetch,
      resolveHost: async () => ['93.184.216.34'],
    })
    // A member of one team who is a guest in another is never a member of the second.
    assert.deepEqual(context.teamIds, ['team_one'])
    assert.deepEqual(context.teamRoles, { team_one: 'member' })
  })
})

test('a different UOA organisation is a refusal, never a local fallback', async () => {
  await withUoaEnv(async () => {
    await assert.rejects(
      readUoaOrganizationRoleContext('org_acme', identity, {
        fetchImpl: (async () => json({ ok: true, org: { org_id: 'org_other', org_role: 'owner' } })) as PinnedFetch,
        resolveHost: async () => ['93.184.216.34'],
      }),
      UoaRosterRejectedError,
    )
  })
})

test('without a current session for the organisation the read never reaches UOA', async () => {
  await withUoaEnv(async () => {
    const deps = {
      fetchImpl: (async () => { throw new Error('must not call upstream') }) as PinnedFetch,
      resolveHost: async () => ['93.184.216.34'],
    }
    for (const session of [undefined, { ...identity, organizationId: 'org_other' }, { ...identity, tokenVersion: null }]) {
      await assert.rejects(
        readUoaOrganizationRoleContext('org_acme', session, deps),
        UoaRosterIdentityError,
      )
    }
  })
})

test('system diagnostic authority comes only from a live matching UOA platform verdict', async () => {
  await withUoaEnv(async () => {
    for (const [role, systemAdmin, organization, expected] of [
      ['owner', undefined, 'org_acme', false],
      ['administrator', false, 'org_acme', false],
      ['member', true, 'org_acme', true],
      ['owner', 'true', 'org_acme', false],
      ['owner', true, 'org_other', false],
    ] as const) {
      const value = await readUoaSystemAdminCapability('org_acme', identity, {
        fetchImpl: (async () => json({ ok: true, system_admin: systemAdmin,
          org: { org_id: organization, org_role: role } })) as PinnedFetch,
        resolveHost: async () => ['93.184.216.34'],
      })
      assert.equal(value, expected)
    }
  })
})
