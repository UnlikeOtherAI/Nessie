import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { UoaOrgRequestRejectedError, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import { executorPairingAuthority } from '../src/services/executor-pairing-identity.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const localTeamId = '00000000-0000-4000-8000-000000000003'
const projectId = '00000000-0000-4000-8000-000000000004'
const settings: UoaDelegatedIdentitySettings = {
  authBaseUrl: 'https://uoa.test', clientSecret: 'test secret', configUrl: 'https://nessie.test/uoa/config.jwt',
  kid: 'test', sourceDomain: 'nessie.test',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
}
const input = {
  organizationId, userId,
  identity: { organizationId: 'org-live', teamId: 'team-live', subject: 'subject-live', tokenVersion: 3 },
}
const fake = () => ({
  organization: { findUnique: async () => ({ id: organizationId, externalOrgId: 'org-live', name: 'Stale name' }) },
  user: { findUnique: async () => ({ uoaSub: 'subject-live' }) },
  team: { findMany: async () => [{ id: localTeamId, externalTeamId: 'team-live' }] },
  project: { findMany: async () => [{ id: projectId, teamId: localTeamId }] },
} as unknown as PrismaClient)
const payload = (role = 'member', teams = ['team-live'], teamRole = role) => ({ org: {
  org_id: 'org-live', org_role: role, teams,
  team_roles: Object.fromEntries(teams.map((team) => [team, teamRole])),
  team_directory: [
    { orgId: 'org-live', teamId: 'team-live', name: 'Live team', orgName: 'Live organisation' },
    { orgId: 'org-live', teamId: 'team-withdrawn', name: 'Withdrawn', orgName: 'Live organisation' },
    { orgId: 'org-other', teamId: 'team-other', name: 'Other organisation', orgName: 'Other organisation' },
  ],
} })
const fixture = async (t: test.TestContext) => {
  const custody = await createUoaAssuranceFixture(input.identity, settings)
  t.after(custody.close)
  return { input: { ...input, identity: custody.identity }, deps: custody.depsFor }
}
const denied = (error: unknown) => error instanceof UoaOrgRequestRejectedError
  ? error.statusCode === 401 || error.statusCode === 403
  : error instanceof Error && 'code' in error
    && ['EXECUTOR_SCOPE_ENTITLEMENT_DENIED', 'SCOPE_ENTITLEMENT_DENIED', 'UOA_AUTHORIZATION_DENIED'].includes(String(error.code))

test('pairing uses live UOA names, membership and role, and explicit product team links', async t => {
  const f = await fixture(t)
  const result = await executorPairingAuthority(fake(), f.input, f.deps(payload()))
  assert.deepEqual(result.options.organization, { id: organizationId, name: 'Live organisation' })
  assert.deepEqual(result.options.teams, [{ id: 'team-live', name: 'Live team', projectIds: [projectId] }])
  assert.equal(result.options.scopes.includes('organization'), false)
  const manager = await executorPairingAuthority(fake(), f.input, f.deps(payload('owner')))
  assert.equal(manager.options.scopes.includes('organization'), true)
})

test('pairing refuses missing identity, epoch mismatch, foreign org and withdrawn team membership', async t => {
  const f = await fixture(t)
  await assert.rejects(executorPairingAuthority(fake(), { organizationId, userId }, f.deps(payload())), denied)
  await assert.rejects(executorPairingAuthority(fake(), {
    ...f.input, identity: { ...f.input.identity, tokenVersion: 2 },
  }, f.deps(payload())), denied)
  await assert.rejects(executorPairingAuthority(fake(), f.input, f.deps({ org: {
    ...payload().org, org_id: 'foreign',
  } })), denied)
  await assert.rejects(executorPairingAuthority(fake(), f.input, f.deps(payload('member', []))), denied)
})

test('pairing refuses a guest, including a member of the organisation who is a guest in this team', async t => {
  const f = await fixture(t)
  await assert.rejects(executorPairingAuthority(fake(), f.input, f.deps(payload('guest'))), denied)
  await assert.rejects(executorPairingAuthority(fake(), f.input,
    f.deps(payload('member', ['team-live'], 'guest'))), denied)
  await assert.rejects(executorPairingAuthority(fake(), f.input, f.deps({ org: {
    ...payload().org, team_roles: {},
  } })), denied)
})

test('pairing team options omit projects the person cannot administer', async t => {
  const f = await fixture(t)
  const prisma = fake()
  prisma.project.findMany = (async (args: { where: { members?: unknown } }) =>
    args.where.members ? [] : [{ id: projectId, teamId: localTeamId }]) as typeof prisma.project.findMany
  const result = await executorPairingAuthority(prisma, f.input, f.deps(payload()))
  assert.deepEqual(result.options.teams, [{ id: 'team-live', name: 'Live team', projectIds: [] }])
  assert.deepEqual(result.options.scopes, ['private'])
})
