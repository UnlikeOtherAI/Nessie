import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import type { PinnedFetch } from '@nessie/runtime'

import {
  readUoaOrganizationNameForSubject,
  readUoaTeamName,
} from '../src/uoa-org-profile.js'
import { UoaRosterUnavailableError } from '../src/uoa-org-request.js'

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
  const previousEnv = { ...process.env }
  Object.assign(process.env, uoaEnv)
  try {
    await run()
  } finally {
    for (const name of Object.keys(process.env)) {
      if (!(name in previousEnv)) delete process.env[name]
    }
    Object.assign(process.env, previousEnv)
  }
}

const identity = {
  organizationId: 'org_external',
  subject: 'subject-1',
  teamId: 'team_active',
  tokenVersion: 7,
}

const read = async (payload: unknown) => {
  const fetchImpl = (async () => new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })) as PinnedFetch
  return readUoaTeamName(
    { externalOrgId: 'org_external', externalTeamId: 'team_target' },
    identity,
    { fetchImpl, resolveHost: async () => ['8.8.8.8'] },
  )
}

test('UOA team labels allow absent names but reject malformed profile values', async () => {
  await withUoaEnv(async () => {
    assert.equal(await read({ id: 'team_target' }), null)
    assert.equal(await read({ id: 'team_target', name: null }), null)
    assert.equal(await read({ id: 'team_target', name: ' Current team ' }), 'Current team')
    await assert.rejects(read({ id: 'team_target', name: 42 }), UoaRosterUnavailableError)
    await assert.rejects(read({ id: 'team_target', name: '   ' }), UoaRosterUnavailableError)
    await assert.rejects(read({ id: 'another-team', name: 'Wrong' }), UoaRosterUnavailableError)
  })
})

test('human-scoped organization label reads carry a subject assertion', async () => {
  await withUoaEnv(async () => {
    let requestUrl: URL | undefined
    let hasAssertion = false
    const name = await readUoaOrganizationNameForSubject(
      'org_external',
      identity,
      {
        fetchImpl: (async (url, init) => {
          requestUrl = url
          hasAssertion = new Headers(init?.headers as HeadersInit).has('x-uoa-subject-assertion')
          return new Response(JSON.stringify({ id: 'org_external', name: 'Current name' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }) as PinnedFetch,
        resolveHost: async () => ['8.8.8.8'],
      },
    )
    assert.equal(name, 'Current name')
    assert.equal(requestUrl?.pathname, '/org/organisations/org_external')
    assert.equal(hasAssertion, true)
  })
})
