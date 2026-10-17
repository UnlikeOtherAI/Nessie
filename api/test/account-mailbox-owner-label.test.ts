import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import type { UoaSessionIdentity } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'
import type { UoaRosterDeps } from '@nessie/team-admin'

import { resolveMailboxTeamName, type AccountViewer } from '../src/services/accounts/account-sources.js'

const externalOrgId = 'org_mailbox'
const externalTeamId = 'team_mailbox'
const localTeamId = '00000000-0000-4000-8000-000000000001'
const identity: UoaSessionIdentity = {
  organizationId: externalOrgId,
  subject: 'person_mailbox',
  teamId: externalTeamId,
  tokenVersion: 3,
}

const uoaEnvironment = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(String(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }),
  )).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnvironment = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnvironment)
  try {
    await run()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

const viewer = (fields: Partial<AccountViewer> = {}): AccountViewer => ({
  isManager: true,
  isOrganizationAdmin: true,
  organizationId: '00000000-0000-4000-8000-000000000002',
  teamId: localTeamId,
  userId: '00000000-0000-4000-8000-000000000003',
  ...fields,
})

const team = (fields: {
  externalOrgId?: string | null
  organizationExternalOrgId?: string | null
  externalTeamId?: string | null
  id?: string
  name?: string | null
} = {}) => ({
  externalOrgId: fields.externalOrgId === undefined ? externalOrgId : fields.externalOrgId,
  externalTeamId: fields.externalTeamId === undefined ? externalTeamId : fields.externalTeamId,
  id: fields.id ?? localTeamId,
  name: fields.name === undefined ? 'Obsolete local label' : fields.name,
  project: { organization: { externalOrgId: fields.organizationExternalOrgId === undefined
    ? externalOrgId
    : fields.organizationExternalOrgId } },
})

test('a bound mailbox team name comes from the matching live UOA subject and exact team', async () => {
  await withUoaEnvironment(async () => {
    let requestedPath = ''
    let subjectAssertion: string | null = null
    const deps: UoaRosterDeps = {
      fetchImpl: (async (url: URL, init: RequestInit | undefined) => {
        requestedPath = url.pathname
        subjectAssertion = new Headers(init?.headers as HeadersInit).get('x-uoa-subject-assertion')
        return new Response(JSON.stringify({ id: externalTeamId, name: 'Current UOA team' }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        })
      }) as PinnedFetch,
      resolveHost: async () => ['93.184.216.34'],
    }
    const result = await resolveMailboxTeamName(team(), viewer({ uoaIdentity: identity, ownerRosterDeps: deps }))

    assert.equal(result, 'Current UOA team')
    assert.equal(requestedPath, `/org/organisations/${externalOrgId}/teams/${externalTeamId}`)
    assert.ok(subjectAssertion)
  })
})

test('bound labels never fall back to local names for another team or another identity', async () => {
  let fetchCount = 0
  const ownerRosterDeps: UoaRosterDeps = {
    fetchImpl: (async (_url: URL, _init: RequestInit | undefined) => {
      fetchCount += 1
      return new Response(JSON.stringify({ id: externalTeamId, name: 'Current UOA team' }), { status: 200 })
    }) as PinnedFetch,
    resolveHost: async () => ['93.184.216.34'],
  }
  assert.equal(await resolveMailboxTeamName(team(), viewer({ ownerRosterDeps })), null)
  assert.equal(await resolveMailboxTeamName(team({ id: 'other-local-team' }), viewer({
    ownerRosterDeps,
    uoaIdentity: identity,
  })), null)
  assert.equal(await resolveMailboxTeamName(team({ externalOrgId: null }), viewer({
    ownerRosterDeps,
    uoaIdentity: identity,
  })), null)
  assert.equal(await resolveMailboxTeamName(team({ externalOrgId: 'org_other' }), viewer({
    ownerRosterDeps,
    uoaIdentity: identity,
  })), null)
  assert.equal(await resolveMailboxTeamName(team(), viewer({
    ownerRosterDeps,
    uoaIdentity: { ...identity, teamId: 'team_other' },
  })), null)
  assert.equal(await resolveMailboxTeamName(team({ externalTeamId: null }), viewer({
    ownerRosterDeps,
    uoaIdentity: identity,
  })), null)
  assert.equal(await resolveMailboxTeamName(team({ organizationExternalOrgId: null }), viewer({
    ownerRosterDeps,
    uoaIdentity: identity,
  })), null)
  assert.equal(fetchCount, 0)
})

test('genuine unbound local team names remain available, but configured UOA has no local fallback', async () => {
  assert.equal(await resolveMailboxTeamName(team({ externalOrgId: null,
    organizationExternalOrgId: null, externalTeamId: null }), viewer({
    ownerRosterDeps: { uoaConfigured: false },
  })), 'Obsolete local label')
  assert.equal(await resolveMailboxTeamName(team({
    externalOrgId: null,
    externalTeamId: null,
    organizationExternalOrgId: null,
  }), viewer({
    ownerRosterDeps: { uoaConfigured: true },
  })), null)
})
