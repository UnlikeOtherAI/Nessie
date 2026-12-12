import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { catalogContentDigest, type DecisionModelClient, type QueueHandler, type QueueJob } from '@nessie/runtime'
import { executeCatalogContentReview } from './catalog-content-review.js'
import { registerWorkerCatalogContentSubscriptions } from '../worker-subscriptions-catalog-content.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async () => {
  const prisma = new PrismaClient(), userId = randomUUID(), subjectId = randomUUID()
  await prisma.user.create({ data: { id: userId, email: `${userId}@catalog.test`, displayName: 'Review operator', superAdmin: true } })
  const snapshot = { format: 1 as const, subjectKind: 'skill_bundle' as const, metadata: { name: 'Research' },
    documents: [{ path: 'SKILL.md', body: 'Check primary sources before writing a conclusion.' }], dependenciesComplete: true }
  const row = await prisma.catalogContentReview.create({ data: {
    subjectId, subjectKind: 'skill_bundle', digest: catalogContentDigest(snapshot), snapshot,
    requestedBy: userId, requestKey: randomUUID(),
  } })
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID() } })
  const job: QueueJob = { id: randomUUID(), topic: 'catalog.content-review', attempt: 1, maxAttempts: 5,
    enqueuedAt: new Date().toISOString(), payload: { reviewId: row.id, actorContext } }
  const clean: DecisionModelClient = { async evaluate(input) {
    assert.equal(input.usage.userId, userId)
    assert.equal(input.usage.teamId, actorContext.tenant.teamId)
    assert.equal(input.usage.systemComponent, 'catalog-content-review')
    return { admission: { type: 'choice', choice: 'safe',
      probabilities: Object.fromEntries(Object.keys(input.questions.admission!.criteria).map((key) => [key, key === 'safe' ? 1 : 0])) } }
  } }
  const dispose = async () => {
    await prisma.catalogContentReview.deleteMany({ where: { subjectId } })
    await prisma.user.delete({ where: { id: userId } })
    await prisma.$disconnect()
  }
  return { prisma, row, userId, job, clean, dispose }
}

dbTest('complete attributed review settles once and duplicate deliveries do not call the model again', async () => {
  const f = await fixture()
  try {
    await executeCatalogContentReview({ prisma: f.prisma, client: f.clean }, f.job)
    const row = await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })
    assert.equal(row.state, 'clean'); assert.equal(row.leaseToken, null); assert.equal(row.attempts, 1)
    assert.deepEqual((row.units as Array<{ path: string }>).map((unit) => unit.path), ['SKILL.md', 'bundle'])
    const forbidden: DecisionModelClient = { async evaluate() { throw new Error('Duplicate called model') } }
    await executeCatalogContentReview({ prisma: f.prisma, client: forbidden }, f.job)
    assert.equal((await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })).state, 'clean')
  } finally { await f.dispose() }
})

dbTest('unavailable service retries durably and preserves a retryable candidate after bounded failures', async () => {
  const f = await fixture()
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(executeCatalogContentReview({ prisma: f.prisma }, f.job), /will retry/)
    }
    await executeCatalogContentReview({ prisma: f.prisma }, f.job)
    const row = await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })
    assert.equal(row.state, 'unavailable'); assert.equal(row.attempts, 3)
    assert.deepEqual(row.snapshot, f.row.snapshot)
    assert.ok(row.completedAt)
  } finally { await f.dispose() }
})

dbTest('review subscription refuses bearer-only checks and requires linked UOA identity on signed calls', async () => {
  const f = await fixture(), handlers: QueueHandler[] = []
  try {
    const config = loadConfig()
    config.model.baseUrl = 'https://ledger.unlikeotherai.com/v1/openai'
    config.model.apiKey = 'synthetic-test-key'
    const deps = { config, prisma: f.prisma, ledgerIdentity: null, abortSignal: new AbortController().signal,
      subscribe: (_topic: string, handler: QueueHandler) => {
        handlers.push(handler)
        return { stop() {}, async abandon() {}, done: Promise.resolve() }
      } }
    registerWorkerCatalogContentSubscriptions(deps, () => { throw new Error('Unsigned client was constructed') })
    await assert.rejects(handlers[0]!(f.job, { signal: deps.abortSignal }), /will retry/)
    assert.equal((await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })).state, 'pending')
    let signed = false
    registerWorkerCatalogContentSubscriptions({ ...deps, ledgerIdentity: { async requestHeaders(usage, options) {
      assert.equal(usage.userId, f.userId)
      assert.equal(options?.requireUoaIdentity, true)
      signed = true
      return { 'synthetic-identity': 'test' }
    } } }, (options) => ({ ...f.clean, async classify() { throw new Error('Unexpected typed classification') },
      async evaluate(input) {
        await options.requestHeaders!(input.usage)
        return f.clean.evaluate(input)
      } }))
    await handlers[1]!(f.job, { signal: deps.abortSignal })
    assert.equal(signed, true)
    assert.equal((await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })).state, 'clean')
  } finally { await f.dispose() }
})

dbTest('an expired lease resumes checked documents and still checks the complete bundle', async () => {
  const f = await fixture(), calls: string[] = []
  try {
    await f.prisma.catalogContentReview.update({ where: { id: f.row.id }, data: {
      state: 'checking', leaseToken: randomUUID(), leaseUntil: new Date(Date.now() - 1000),
      units: [{ path: 'SKILL.md', state: 'clean' }],
    } })
    await executeCatalogContentReview({ prisma: f.prisma, client: { async evaluate(input) {
      calls.push(String(input.state.evidenceKind)); return f.clean.evaluate(input)
    } } }, f.job)
    assert.deepEqual(calls, ['complete_bundle'])
  } finally { await f.dispose() }
})

dbTest('a lost check lease cannot mark a snapshot clean and revoked operators do not scan', async () => {
  const f = await fixture()
  try {
    const changed: DecisionModelClient = { async evaluate(input) {
      await f.prisma.catalogContentReview.update({ where: { id: f.row.id }, data: { leaseToken: randomUUID() } })
      return f.clean.evaluate(input)
    } }
    await assert.rejects(executeCatalogContentReview({ prisma: f.prisma, client: changed }, f.job), /lease was lost/)
    assert.notEqual((await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })).state, 'clean')
    await f.prisma.user.update({ where: { id: f.userId }, data: { superAdmin: false } })
    await executeCatalogContentReview({ prisma: f.prisma, client: changed }, f.job)
    assert.equal((await f.prisma.catalogContentReview.findUniqueOrThrow({ where: { id: f.row.id } })).state, 'unavailable')
  } finally { await f.dispose() }
})
