import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { classifyError, resolveRecovery } from './error-classification.js'
import { RunAuthorityUnavailableError, resolveRunLiveEntitlements } from './run-live-authority.js'
import { isFatalToolExecutionError, shouldRetryRunWithoutTerminalizing } from './tool-execution-errors.js'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = {
  authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture-secret',
  configUrl: 'https://nessie.example.test/config', kid: 'fixture-kid',
  privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  sourceDomain: 'nessie.example.test',
}
const identity = { organizationId: 'external-org', subject: 'person', teamId: 'external-team', tokenVersion: 4 }
const input = { organizationId: 'local-org', uoaIdentity: identity, userId: 'local-user' }
const prisma = {
  organization: { findUnique: async () => ({ externalOrgId: 'external-org' }) },
  organizationMember: { findFirst: async () => ({ id: 'member' }) },
  productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'person', uoaTokenVersion: 4 }) },
  team: { findMany: async () => [{ id: 'local-team' }] },
} as unknown as PrismaClient
const deps = (fetchImpl: typeof fetch) => ({
  fetchImpl: fetchImpl as never, resolveHost: async () => ['8.8.8.8'] as never, settings,
})
const allowed = () => new Response(JSON.stringify({
  org: { org_id: 'external-org', org_role: 'member', teams: ['external-team'] },
}), { status: 200 })

test('a temporary UOA failure blocks disclosure, then a fresh check admits the same person', async () => {
  let calls = 0
  const check = () => resolveRunLiveEntitlements(prisma, input, deps(async () => {
    calls += 1
    return calls === 1 ? new Response('unavailable', { status: 503 }) : allowed()
  }))
  await assert.rejects(check(), (error: unknown) => {
    assert(error instanceof RunAuthorityUnavailableError)
    assert.equal(isFatalToolExecutionError(error), true)
    assert.equal(shouldRetryRunWithoutTerminalizing(error, { attempt: 1, maxAttempts: 3 }), true)
    assert.equal(shouldRetryRunWithoutTerminalizing(error, { attempt: 3, maxAttempts: 3 }), false)
    assert.equal(classifyError(error), 'identity_authority_unavailable')
    assert.deepEqual(resolveRecovery(classifyError(error), 0, { remaining: 0, total: 0 }),
      { action: 'fail_run' })
    return true
  })
  assert.deepEqual(await check(), {
    kind: 'uoa', organizationId: 'local-org', organizationRole: 'member',
    teamIds: ['local-team'], teamRoles: {}, userId: 'local-user',
  })
  assert.equal(calls, 2, 'a failed check is not cached as authority')
})

test('UOA authentication and permission refusals remain denials, not retryable outages', async () => {
  for (const status of [401, 403]) {
    const result = await resolveRunLiveEntitlements(prisma, input, deps(async () =>
      new Response('refused', { status })))
    assert.deepEqual(result, { kind: 'denied' })
  }
})

test('a network failure is unavailable and a changed identity is denied before transport', async () => {
  await assert.rejects(resolveRunLiveEntitlements(prisma, input, deps(async () => {
    throw new Error('connection reset')
  })), RunAuthorityUnavailableError)
  let calls = 0
  const wrong = await resolveRunLiveEntitlements(prisma, {
    ...input, uoaIdentity: { ...identity, subject: 'another-person' },
  }, deps(async () => {
    calls += 1
    return allowed()
  }))
  assert.deepEqual(wrong, { kind: 'denied' })
  assert.equal(calls, 0)
})
