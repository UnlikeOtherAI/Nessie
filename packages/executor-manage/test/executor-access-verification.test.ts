import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorVerificationBinding, type ExecutorVerificationTarget } from '../src/executor-access-verification.js'
import { hashExecutorContinuationValue } from '../src/executor-continuation-security.js'

const actor = {
  actor: { actorId: 'person' }, tenant: { organizationId: 'org' },
} as AuthorizedActionContext
const input: ExecutorVerificationTarget = { kind: 'access_change', continuationId: 'change', confirmationToken: 'secret' }
const row = {
  id: 'change', executorId: 'machine', actorUserId: 'person', status: 'pending',
  expiresAt: new Date(Date.now() + 60_000), verificationChallengeId: 'nonce',
  subjectDigest: 'terms', confirmationTokenHash: hashExecutorContinuationValue('secret'),
}
const db = (record: unknown, subject = 'access_change') => ({ executorContinuation: { findFirst: async (args: unknown) => {
  assert.deepEqual(args, { where: {
    id: 'change', actorUserId: 'person', subject, executor: { organizationId: 'org' },
  } })
  return record
} } }) as unknown as PrismaClient

test('proof binds each change, actor, machine, nonce and immutable terms', async () => {
  const original = await executorVerificationBinding(db(row), actor, input)
  assert.match(original.actionDigest, /^[a-f0-9]{64}$/)
  for (const field of ['id', 'executorId', 'actorUserId', 'verificationChallengeId', 'subjectDigest']) {
    const next = await executorVerificationBinding(db({ ...row, [field]: 'different' }), actor, input)
    assert.notEqual(next.actionDigest, original.actionDigest)
  }
})

test('unknown, wrong-token, used, expired and unverified continuations cannot request a factor', async () => {
  for (const record of [null, { ...row, confirmationTokenHash: 'wrong' }, { ...row, status: 'consumed' },
    { ...row, expiresAt: new Date(0) }, { ...row, verificationChallengeId: null }]) {
    await assert.rejects(executorVerificationBinding(db(record), actor, input))
  }
})

test('a draft promotion is looked up as one, and its proof never matches an access change', async () => {
  const promotion: ExecutorVerificationTarget = { ...input, kind: 'workspace_promotion' }
  const applied = await executorVerificationBinding(db(row, 'invocation'), actor, promotion)
  const access = await executorVerificationBinding(db(row), actor, input)
  assert.equal(applied.executorId, 'machine')
  assert.match(applied.actionDigest, /^[a-f0-9]{64}$/)
  assert.notEqual(applied.actionDigest, access.actionDigest)
  await assert.rejects(executorVerificationBinding(db(null, 'invocation'), actor, promotion),
    { code: 'EXECUTOR_PROMOTION_NOT_FOUND' })
  await assert.rejects(executorVerificationBinding(db({ ...row, status: 'consumed' }, 'invocation'), actor, promotion),
    { code: 'EXECUTOR_PROMOTION_STALE' })
})
