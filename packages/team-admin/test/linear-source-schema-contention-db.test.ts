import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'
import { fixture } from './linear-managed-move-fixture.js'
import { refreshLinearSourceSchema } from '../src/linear-source-schema.js'
import { isLinearSourceLockUnavailable, LinearSourceContentionError } from '../src/linear-source-retry.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const barrier = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const observedRefresh = async (s: Awaited<ReturnType<typeof fixture>>) => {
  const contended = barrier()
  const observed = s.prisma.$extends({ query: { async $queryRaw({ args, query }) {
    assert.ok(!/FROM (tasks|projects).*FOR /s.test(JSON.stringify(args)), 'unchanged refresh has no broad locks')
    try { return await query(args) } catch (cause) {
      if (isLinearSourceLockUnavailable(cause)) contended.release()
      throw cause
    }
  } } }) as unknown as PrismaClient
  const description = await s.adapter.describeContainer()
  const pending = refreshLinearSourceSchema(observed, s.source.id, description)
  return { pending, contended }
}

dbTest('unchanged schema polling recovers from a slow managed effect without blocking unrelated project work', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const entered = barrier()
  const resume = barrier()
  t.after(resume.release)
  s.beforeEffect(async () => { entered.release(); await resume.promise })
  const move = s.move('started')
  await entered.promise
  const { pending, contended } = await observedRefresh(s)
  await contended.promise // The real PostgreSQL lock timeout has released the failed transaction.
  try {
    await s.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', '500ms', true)`
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
      await tx.project.update({ where: { id: s.project.id }, data: { name: 'Independent edit' } })
    })
    await delay(350) // Authority is acquired after an ordinary >1 second overlap, not before the wait.
  } finally { resume.release() }
  assert.equal('error' in await move, false)
  assert.equal(await pending, true)
  assert.deepEqual(s.effects, ['started'])
})

for (const change of ['configuration', 'connection', 'revocation'] as const) {
  dbTest(`unchanged polling refuses a concurrent owner ${change} instead of applying captured choices`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    const replacement = change === 'connection' ? await s.prisma.boardSourceConnection.create({ data: {
      organizationId: s.org.id, ownerUserId: s.user.id, provider: 'linear', externalAccountId: randomUUID(),
      externalTenantId: s.connection.externalTenantId } }) : null
    const held = barrier()
    const resume = barrier()
    t.after(resume.release)
    const holder = s.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${s.source.id}::uuid FOR NO KEY UPDATE`
      held.release()
      await resume.promise
      if (change === 'configuration') await tx.boardSource.update({ where: { id: s.source.id },
        data: { linearBoardConfig: { ...s.config, projectIds: [] } } })
      if (replacement) await tx.boardSource.update({ where: { id: s.source.id },
        data: { connectionId: replacement.id } })
    }, { timeout: 10_000 })
    await held.promise
    const { pending, contended } = await observedRefresh(s)
    // Attach rejection handling before releasing the source fence.
    const refused = assert.rejects(pending, cause => change !== 'revocation'
      ? cause instanceof LinearSourceContentionError
      : cause instanceof Error && cause.message === 'LINEAR_OWNER_ACCESS_REVOKED')
    await contended.promise
    if (change === 'revocation') await s.prisma.projectMember.deleteMany({ where: {
      projectId: s.project.id, userId: s.user.id } })
    await delay(350)
    resume.release()
    await holder
    await refused
    const current = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    assert.deepEqual(current.linearBoardConfig, { ...s.config, projectIds: change === 'configuration' ? [] : null })
    assert.equal(current.connectionId, replacement?.id ?? s.connection.id)
    assert.deepEqual(s.effects, [])
  })
}
