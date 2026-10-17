import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import type { PinnedFetch } from '@nessie/runtime'

import { readUoaOrganizationTeam } from '../src/uoa-org-team-read.js'
import { UoaRosterRejectedError, UoaRosterUnavailableError } from '../src/uoa-org-request.js'
import type { UoaRosterDeps } from '../src/uoa-org-request.js'

const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key.export({
    type: 'pkcs8',
    format: 'pem',
  })).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = new Map(Object.keys(uoaEnv).map((name) => [name, process.env[name]]))
  Object.assign(process.env, uoaEnv)
  try {
    await run()
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

const team = { externalOrgId: 'org_external', externalTeamId: 'team_exact' }
const deps = (fetchImpl: PinnedFetch, onRequest?: (url: URL) => void): UoaRosterDeps => ({
  fetchImpl: async (url, init) => {
    onRequest?.(url)
    return fetchImpl(url, init)
  },
  resolveHost: async () => ['8.8.8.8'],
})
const answerWith = (response: Response): PinnedFetch => async () => response

test('organization team reader accepts a current null label after exact binding validation', async () => {
  await withUoaEnv(async () => {
    let requested: URL | undefined
    const current = await readUoaOrganizationTeam(team, deps(answerWith(
      new Response(JSON.stringify({ id: 'team_exact', orgId: 'org_external', name: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })),
      (url) => { requested = url },
    ))
    assert.deepEqual(current, { id: 'team_exact', orgId: 'org_external', name: null })
    assert.equal(requested?.pathname, '/org/organisations/org_external/teams/team_exact')

    const named = await readUoaOrganizationTeam(team, deps(answerWith(new Response(JSON.stringify({
      id: 'team_exact', orgId: 'org_external', name: ' Current team ',
    }), { status: 200, headers: { 'content-type': 'application/json' } }))))
    assert.equal(named.name, 'Current team')
  })
})

test('organization team reader refuses missing, malformed, or mismatched hierarchy data', async () => {
  await withUoaEnv(async () => {
    for (const payload of [
      { id: 'team_exact', orgId: 'org_external' },
      { id: 'team_exact', orgId: 'org_external', name: undefined },
      { id: 'team_exact', orgId: 'org_external', name: '   ' },
      { id: 'team_exact', orgId: 'org_external', name: 42 },
      { id: 'other_team', orgId: 'org_external', name: 'Team' },
      { id: 'team_exact', orgId: 'other_org', name: 'Team' },
    ]) {
      await assert.rejects(readUoaOrganizationTeam(team, deps(answerWith(new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })))), UoaRosterUnavailableError)
    }
  })
})

test('organization team reader preserves upstream refusal and outage outcomes', async () => {
  await withUoaEnv(async () => {
    await assert.rejects(readUoaOrganizationTeam(team, deps(answerWith(new Response(JSON.stringify({
      code: 'TEAM_ACCESS_DENIED',
    }), { status: 403, headers: { 'content-type': 'application/json' } })))), (error: unknown) =>
      error instanceof UoaRosterRejectedError && error.statusCode === 403)
    await assert.rejects(readUoaOrganizationTeam(team, deps(async () => {
      throw new Error('network unavailable')
    })), UoaRosterUnavailableError)
  })
})
