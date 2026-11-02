import assert from 'node:assert/strict'
import test from 'node:test'
import { createBoundWorkerAuthorityFixture } from './uoa-human-authority.fixture.js'
import { classifyError, resolveRecovery } from './error-classification.js'
import { RunAuthorityUnavailableError, resolveRunLiveEntitlements } from './run-live-authority.js'
import { isFatalToolExecutionError, shouldRetryRunWithoutTerminalizing } from './tool-execution-errors.js'

const inputOf = (f: ReturnType<typeof createBoundWorkerAuthorityFixture>) => ({
  organizationId: f.organizationId, userId: f.userId, uoaIdentity: f.identity,
})

test('a temporary UOA failure blocks disclosure, then a fresh check admits the same person', async () => {
  const f = createBoundWorkerAuthorityFixture()
  f.state.httpStatus = 503
  const check = () => resolveRunLiveEntitlements(f.prisma, inputOf(f), f.deps)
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
  assert.equal(f.state.requests, 3, 'the outage exhausts only the bounded GET attempts')
  const failedRequests = f.state.requests
  f.state.httpStatus = 200
  assert.deepEqual(await check(), { kind: 'uoa', organizationId: f.organizationId,
    organizationRole: 'member', teamIds: [f.teamId], teamRoles: { [f.externalTeamId]: 'member' }, userId: f.userId })
  assert.equal(f.state.requests, failedRequests + 1, 'recovery checks authority afresh exactly once')
})

test('UOA authentication and permission refusals remain denials, not retryable outages', async () => {
  for (const status of [401, 403]) {
    const f = createBoundWorkerAuthorityFixture()
    f.state.httpStatus = status
    assert.deepEqual(await resolveRunLiveEntitlements(f.prisma, inputOf(f), f.deps), { kind: 'denied' })
    assert.equal(f.state.requests, 1, 'definitive denials never retry')
  }
})

test('a network failure is unavailable and a changed identity is denied before transport', async () => {
  const f = createBoundWorkerAuthorityFixture()
  await assert.rejects(resolveRunLiveEntitlements(f.prisma, inputOf(f), { ...f.deps,
    fetchImpl: async () => { throw new Error('connection reset') } }), RunAuthorityUnavailableError)
  const before = f.state.requests
  assert.deepEqual(await resolveRunLiveEntitlements(f.prisma, { ...inputOf(f),
    uoaIdentity: { ...f.identity, subject: 'another-person' } }, f.deps), { kind: 'denied' })
  assert.equal(f.state.requests, before)
})
