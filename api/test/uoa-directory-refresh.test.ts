import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError, type PinnedFetch } from '@nessie/runtime'
import { readCurrentUoaTeamDirectory } from '../src/services/uoa-directory-refresh.js'
import { loadUoaTeamDirectory } from '../src/services/auth.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', clientSecret: 'test-secret', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', privateKeyPem }
const identity = { subject: 'canonical-person', organizationId: 'upstream-org', teamId: 'upstream-team', tokenVersion: 2 }
const directory = { ok: true, org: { org_id: identity.organizationId, teams: [identity.teamId],
  team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId, name: 'Live team', orgName: 'Live org' }],
  pending_invites: [] } }
const depsFor = (payload: unknown, status = 200) => ({ settings, resolveHost: async () => ['93.184.216.34'],
  fetchImpl: (async () => new Response(JSON.stringify(payload), { status })) as PinnedFetch })

test('hierarchy reads use canonical UOA data without a durable membership or label fallback', async () => {
  const forbidden = () => { throw new Error('local hierarchy must not be an identity source') }
  const prisma = { team: { findMany: async () => [] }, scopedSetting: { findMany: async () => [] },
    organizationMember: { findMany: forbidden },
    teamMember: { findMany: forbidden }, user: { findUnique: forbidden } }
  const result = await loadUoaTeamDirectory(prisma as never, 'product-reference', {
    identity, organizationId: 'local-container', providerType: 'uoa' }, depsFor(directory))
  assert.equal(result.uoaTeams?.[0]?.label, 'Live team')
  assert.equal(result.uoaTeams?.[0]?.orgName, 'Live org')
  assert.equal(result.uoaTeams?.[0]?.teamId, identity.teamId)
})

test('pending invitations carry the interface for their exact UOA team', async () => {
  const family = { orgId: 'family-org', teamId: 'family-team', teamName: 'Family' }
  const work = { orgId: 'work-org', teamId: 'work-team', teamName: 'Work' }
  const prisma = { team: { findMany: async () => [] }, scopedSetting: { findMany: async () => [{
    value: 'family', team: { externalOrgId: family.orgId, externalTeamId: family.teamId },
  }] } }
  const result = await loadUoaTeamDirectory(prisma as never, 'product-reference', {
    identity, organizationId: 'local-container', providerType: 'uoa',
  }, depsFor({ ...directory, org: {
    ...directory.org, pending_invites: [
      { inviteId: 'family-invite', ...family },
      { inviteId: 'work-invite', ...work },
    ],
  } }))
  assert.deepEqual(result.uoaPendingInvites?.map(({ inviteId, interface: scope }) => ({ inviteId, scope })), [
    { inviteId: 'family-invite', scope: 'family' },
    { inviteId: 'work-invite', scope: 'work' },
  ])
})

test('a failed later read never reuses a prior hierarchy answer', async () => {
  await readCurrentUoaTeamDirectory(identity, depsFor(directory))
  await assert.rejects(readCurrentUoaTeamDirectory(identity, depsFor({}, 503)), UoaOrgRequestUnavailableError)
  await assert.rejects(readCurrentUoaTeamDirectory(identity, depsFor({}, 403)), UoaOrgRequestRejectedError)
})

test('missing proof and wrong organisation never produce a directory', async () => {
  await assert.rejects(readCurrentUoaTeamDirectory(undefined, depsFor(directory)), UoaOrgRequestRejectedError)
  await assert.rejects(readCurrentUoaTeamDirectory(identity, depsFor({ ...directory,
    org: { ...directory.org, org_id: 'other-org' } })), UoaOrgRequestUnavailableError)
  await assert.rejects(readCurrentUoaTeamDirectory(identity, depsFor({ ok: true })), UoaOrgRequestUnavailableError)
})

test('a canonical empty directory stays empty instead of expanding local references', async () => {
  const result = await readCurrentUoaTeamDirectory(identity, depsFor({ ...directory,
    org: { ...directory.org, teams: [], team_directory: [] } }))
  assert.deepEqual(result.entries, [])
})
