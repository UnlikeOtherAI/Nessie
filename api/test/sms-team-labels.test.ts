import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import type { UoaSessionIdentity } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'
import type { UoaRosterDeps } from '@nessie/team-admin'

import { readSmsTeamLabels } from '../src/services/comms/sms-team-labels.js'

const externalOrgId = 'uoa-sms-org'
const identity: UoaSessionIdentity = {
  organizationId: externalOrgId,
  subject: 'sms-reader-subject',
  teamId: 'uoa-selected-team',
  tokenVersion: 2,
}
const environment = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'sms-test-secret',
  UOA_CONFIG_JWT_KID: 'sms-test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(String(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }),
  )).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withEnvironment = async (run: () => Promise<void>): Promise<void> => {
  const prior = new Map(Object.keys(environment).map((key) => [key, process.env[key]]))
  Object.assign(process.env, environment)
  try {
    await run()
  } finally {
    for (const [key, value] of prior) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const rosterDeps = (fetchImpl: PinnedFetch): UoaRosterDeps => ({
  fetchImpl,
  resolveHost: async () => ['8.8.8.8'],
})

test('SMS retains an authorized UOA team when its current label is null', async () => {
  await withEnvironment(async () => {
    const requested: string[] = []
    const result = await readSmsTeamLabels(externalOrgId, [
      { id: 'local-team-id', externalOrgId, externalTeamId: 'uoa-selected-team', name: 'Old copied label' },
      { id: 'wrong-binding', externalOrgId: 'another-org', externalTeamId: 'uoa-other-team', name: 'Wrong org' },
      { id: 'partial-binding', externalOrgId, externalTeamId: null, name: 'Old partial label' },
    ], identity, rosterDeps(async (input) => {
      requested.push(new URL(String(input)).pathname)
      return new Response(JSON.stringify({ id: 'uoa-selected-team', orgId: externalOrgId, name: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }))

    assert.deepEqual(result, [{ id: 'local-team-id', name: null }])
    assert.deepEqual(requested, ['/org/organisations/uoa-sms-org/teams/uoa-selected-team'])
  })
})

test('SMS refuses mismatched, missing, and denied UOA team bindings without local label fallback', async () => {
  await withEnvironment(async () => {
    const teams = [
      { id: 'mismatched', externalOrgId: 'other-org', externalTeamId: 'uoa-team', name: 'Copied' },
      { id: 'missing', externalOrgId, externalTeamId: null, name: 'Copied' },
    ]
    let calls = 0
    assert.deepEqual(await readSmsTeamLabels(externalOrgId, teams, identity, rosterDeps(async () => {
      calls += 1
      return new Response('{}', { status: 200 })
    })), [])
    assert.equal(calls, 0)
    assert.deepEqual(await readSmsTeamLabels(externalOrgId, [
      { id: 'denied', externalOrgId, externalTeamId: 'uoa-denied-team', name: 'Copied' },
    ], identity, rosterDeps(async () => {
      calls += 1
      return new Response(JSON.stringify({ code: 'TEAM_ACCESS_DENIED' }), { status: 403,
        headers: { 'content-type': 'application/json' } })
    })), [])
    assert.equal(calls, 1)
  })
})

test('SMS omits a bound team label when UOA is unavailable without using its stored name', async () => {
  await withEnvironment(async () => {
    const result = await readSmsTeamLabels(externalOrgId, [
      { id: 'local-team-id', externalOrgId, externalTeamId: 'uoa-selected-team', name: 'Old copied label' },
    ], identity, rosterDeps(async () => new Response('unavailable', { status: 503 })))

    assert.deepEqual(result, [])
  })
})
