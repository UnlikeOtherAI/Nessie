import assert from 'node:assert/strict'
import { Prisma, type PrismaClient } from '@prisma/client'
import { setTimeout as delay } from 'node:timers/promises'
import { claimSentMessageEmbedding } from '../../../api/src/services/message-embedding.js'
import test from 'node:test'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { messageContentHash } from '@nessie/db'
import { personalAdmissionFixture } from '../../../api/test/fixtures/personal-inference-admission.js'
import { executeMessageEmbedJob } from '../../src/control/message-embed.js'
import { backfillMessageEmbeddings } from '../../src/control/message-embedding-backfill.js'
import { sweepMessageEmbeddings } from '../../src/control/message-embedding-sweep.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const model = 'personal-source-embedding-spy'

const spy = (prisma: PrismaClient) => {
  let contentReads = 0, calls = 0, modelAccessAllowed = false
  const client = new Proxy(prisma, { get(target, property) {
    if (property === '$transaction') return (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      target.$transaction(tx => run(new Proxy(tx, { get(transaction, member) {
        if (member === 'message') return new Proxy(transaction.message, { get(delegate, method) {
          if (method === 'findFirst') return (query: Parameters<typeof delegate.findFirst>[0]) => {
            if (query?.select?.content) contentReads++
            return delegate.findFirst(query)
          }
          return Reflect.get(delegate, method)
        } })
        return Reflect.get(transaction, member)
      } })))
    return Reflect.get(target, property)
  } })
  const modelClient = { get embeddingModel() {
    if (!modelAccessAllowed) throw new Error('Deployment client property reached before private source admission')
    return model
  }, embedMany: async (texts: string[]) => {
    calls++
    return texts.map(() => Array<number>(EMBEDDING_DIMENSIONS).fill(0.1))
  } }
  return { prisma: client, modelClient, allowModelAccess: () => { modelAccessAllowed = true }, counts: () => ({ contentReads, calls }) }
}

for (const builtin of [undefined, 'personal_assistant', 'agent-designer'] as const) {
  dbTest(`${builtin ?? 'custom'} first personal message never reaches embedding reads, sweeps or backfill`, async t => {
    const f = await personalAdmissionFixture(t, builtin)
    await f.prisma.run.update({ where: { id: f.pin.personalAuthority.runId },
      data: { personalInferenceSnapshot: Prisma.DbNull } })
    await f.prisma.thread.update({ where: { id: f.thread.id }, data: { agentId: f.seed.agentId } })
    const deps = spy(f.prisma)
    const payload = { messageId: f.origin.id, organizationId: f.seed.organizationId,
      contentHash: messageContentHash(f.origin.content), embeddingModel: model }
    await executeMessageEmbedJob(deps, payload)
    assert.deepEqual(deps.counts(), { contentReads: 0, calls: 0 })
    assert.equal((await f.prisma.message.findUniqueOrThrow({ where: { id: f.origin.id } })).embeddingSource,
      'omitted_private_source')
    await f.prisma.agent.update({ where: { id: f.seed.agentId },
      data: { provider: 'subscription/deepseek', model: 'deepseek-chat', localInferenceBindingId: null } })
    if (builtin) await f.prisma.modelSubscriptionAgentGrant.updateMany({ where: { agentId: f.seed.agentId },
      data: { provider: 'subscription/deepseek', model: 'deepseek-chat', localInferenceBindingId: null } })
    await executeMessageEmbedJob(deps, payload)
    assert.equal((await backfillMessageEmbeddings(deps.prisma, {
      organizationId: f.seed.organizationId, embeddingModel: model })).queued, 0)
    assert.equal(await sweepMessageEmbeddings(deps.prisma, {
      organizationId: f.seed.organizationId, embeddingModel: model }), 0)
    assert.deepEqual(deps.counts(), { contentReads: 0, calls: 0 })
    await assert.rejects(f.prisma.message.update({ where: { id: f.origin.id },
      data: { embeddingSource: 'deployment' } }))

    // New messages on the same private Chinese/default route keep ordinary embedding behavior.
    const paid = await f.prisma.message.create({ data: { threadId: f.thread.id, role: 'user',
      userId: f.owner.id, content: 'Nová zpráva na původní placené cestě.' } })
    deps.allowModelAccess()
    await executeMessageEmbedJob(deps, { ...payload, messageId: paid.id,
      contentHash: messageContentHash(paid.content) })
    assert.deepEqual(deps.counts(), { contentReads: 1, calls: 1 })
  })
}

dbTest('earlier personal run prevents a later deployment-funded thread from embedding old or new input', async t => {
  const f = await personalAdmissionFixture(t)
  await f.prisma.thread.update({ where: { id: f.thread.id }, data: { agentId: f.seed.agentId } })
  await f.prisma.agent.update({ where: { id: f.seed.agentId },
    data: { provider: 'openai', model: 'paid', localInferenceBindingId: null } })
  const deps = spy(f.prisma)
  await executeMessageEmbedJob(deps, { messageId: f.origin.id, organizationId: f.seed.organizationId,
    embeddingModel: model, contentHash: messageContentHash(f.origin.content) })
  assert.equal((await backfillMessageEmbeddings(deps.prisma, {
    organizationId: f.seed.organizationId, embeddingModel: model })).queued, 0)
  assert.equal(await sweepMessageEmbeddings(deps.prisma, {
    organizationId: f.seed.organizationId, embeddingModel: model }), 0)
  assert.deepEqual(deps.counts(), { contentReads: 0, calls: 0 })
  await f.prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${f.seed.organizationId}`
})


for (const first of ['save', 'send'] as const) {
  dbTest(`actual message source stamp and model Save share the ${first}-first serialization fence`, async t => {
    const f = await personalAdmissionFixture(t)
    await f.prisma.run.update({ where: { id: f.pin.personalAuthority.runId },
      data: { personalInferenceSnapshot: Prisma.DbNull } })
    await f.prisma.thread.update({ where: { id: f.thread.id }, data: { agentId: f.seed.agentId } })
    await f.prisma.agent.update({ where: { id: f.seed.agentId },
      data: { provider: 'openai', model: 'paid', localInferenceBindingId: null } })
    let enter!: () => void, release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const save = async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${f.seed.agentId}:tool_policy`}, 0))`
      await tx.agent.update({ where: { id: f.seed.agentId }, data: {
        provider: 'executor/chatgpt', model: f.pin.modelName, localInferenceBindingId: f.binding.id } })
    }
    const send = (tx: Prisma.TransactionClient) =>
      claimSentMessageEmbedding(tx, undefined, f.origin, f.seed.organizationId)
    const holder = f.prisma.$transaction(async tx => {
      await (first === 'save' ? save(tx) : send(tx))
      enter()
      await gate
    }, { timeout: 10_000 })
    let waiter: Promise<unknown> | undefined, finished = false
    try {
      await Promise.race([entered, holder.then(() => { throw new Error('Holder exited before entering') }),
        delay(4_000).then(() => { throw new Error('Source holder never entered') })])
      waiter = f.prisma.$transaction(tx => first === 'save' ? send(tx) : save(tx))
      void waiter.then(() => { finished = true }, () => { finished = true })
      await delay(50)
      assert.equal(finished, false)
    } finally { release(); await holder; await waiter }
    const stamped = await f.prisma.message.findUniqueOrThrow({ where: { id: f.origin.id } })
    assert.equal(stamped.embeddingSource, first === 'save' ? 'omitted_private_source' : 'deployment')
    const deps = spy(f.prisma)
    await executeMessageEmbedJob(deps, { messageId: f.origin.id, organizationId: f.seed.organizationId,
      embeddingModel: model, contentHash: messageContentHash(f.origin.content) })
    assert.deepEqual(deps.counts(), { contentReads: 0, calls: 0 })
    assert.equal((await f.prisma.message.findUniqueOrThrow({ where: { id: f.origin.id } })).embeddingSource,
      'omitted_private_source')
  })
}


dbTest('a private builtin grant never changes paid embedding on a shared channel with one human member', async t => {
  const f = await personalAdmissionFixture(t, 'personal_assistant')
  await f.prisma.run.update({ where: { id: f.pin.personalAuthority.runId },
    data: { personalInferenceSnapshot: Prisma.DbNull } })
  await f.prisma.thread.update({ where: { id: f.thread.id }, data: { agentId: f.seed.agentId } })
  await f.prisma.channel.update({ where: { id: f.thread.channelId }, data: {
    type: 'standard', visibility: 'public', dmKey: null } })
  const deps = spy(f.prisma)
  deps.allowModelAccess()
  await executeMessageEmbedJob(deps, { messageId: f.origin.id, organizationId: f.seed.organizationId,
    embeddingModel: model, contentHash: messageContentHash(f.origin.content) })
  assert.deepEqual(deps.counts(), { contentReads: 1, calls: 1 })
  assert.equal((await f.prisma.message.findUniqueOrThrow({ where: { id: f.origin.id } })).embeddingSource, 'deployment')
})
