import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'
import type { BoardSourceAdapter } from '@nessie/board-sources'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { PreparedUoaReadExpired } from '@nessie/runtime'
import { createLinearSourceAuthorityReader } from '../src/linear-source-authority-snapshot.js'
import { fixture, secret } from './linear-managed-move-fixture.js'
import { createBoardSourceWriteBack } from '../src/board-source-writeback.js'
import { moveProjectTaskToColumn } from '../src/project-task-move.js'
import { applyInboundItem, createInboundItemApplier, parseFieldMappings, parseStateMapping }
  from '../src/board-source-apply.js'
import { waitForLinearSourceRetry, LINEAR_SOURCE_RETRY_WINDOW_MS, LinearSourceContentionError }
  from '../src/linear-source-retry.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const barrier = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const sourceContext = async (s: Awaited<ReturnType<typeof fixture>>) => {
  const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  return { ...source, stateMapping: parseStateMapping(source.stateMapping),
    fieldMappings: parseFieldMappings(source.fieldMappings), identityByExternalUserId: new Map() }
}
const pausedMove = async (s: Awaited<ReturnType<typeof fixture>>) => {
  const entered = barrier()
  const resume = barrier()
  let once = false
  const delayed = s.prisma.$extends({ query: { taskBoardPlacement: { async findMany({ args, query }) {
    if (!once) { once = true; entered.release(); await resume.promise }
    return query(args)
  } } } }) as unknown as PrismaClient
  const writeBack = createBoardSourceWriteBack({ prisma: delayed, encryptionSecret: secret,
    resolveAdapter: () => s.adapter as BoardSourceAdapter })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  const pending = moveProjectTaskToColumn(delayed, { taskId: s.task.id, organizationId: s.org.id,
    actorId: s.user.id, actorContext: s.actorContext, columnId: column.id, origin: { kind: 'session' } }, writeBack)
  await entered.promise
  return { pending, resume }
}

for (const order of ['webhook-first', 'move-first'] as const) {
  dbTest(`confirmed own echo reconciles once with the real actor: ${order}`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    const context = await sourceContext(s)
    if (order === 'webhook-first') {
      const { pending, resume } = await pausedMove(s)
      t.after(resume.release)
      try {
        await applyInboundItem(s.prisma, context, s.fresh())
        await applyInboundItem(s.prisma, context, s.fresh())
      } finally { resume.release() }
      assert.equal('error' in await pending, false)
    } else {
      assert.equal('error' in await s.move('started'), false)
      await applyInboundItem(s.prisma, context, s.fresh())
      await applyInboundItem(s.prisma, context, s.fresh())
    }
    const events = await s.prisma.taskEvent.findMany({ where: { taskId: s.task.id,
      eventType: { in: ['status_changed', 'column_entered'] } } })
    const columns = events.filter(row => row.eventType === 'column_entered')
    assert.equal(columns.length, 1)
    assert.ok(events.every(row => (row.payload as { by: string }).by === s.user.id))
    assert.ok(events.every(row => (row.payload as { origin: { kind: string } }).origin.kind === 'session'))
    assert.deepEqual(s.effects, ['started'])
    const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
    assert.equal(link.remoteStateId, 'started')
    assert.ok(link.outboundFingerprint)
  })
}

for (const intervening of ['remote-aba', 'remote-same-state-new-revision', 'local-edit'] as const) {
  dbTest(`an own echo cannot bless an intervening ${intervening}`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    const context = await sourceContext(s)
    const { pending, resume } = await pausedMove(s)
    t.after(resume.release)
    try {
      await applyInboundItem(s.prisma, context, s.fresh())
      if (intervening === 'remote-aba') {
        await applyInboundItem(s.prisma, context, { ...s.fresh(), stateId: 'review', stateName: 'In Review' })
        await applyInboundItem(s.prisma, context, s.fresh()) // same fingerprint and provider timestamp as A
      } else if (intervening === 'remote-same-state-new-revision') {
        await applyInboundItem(s.prisma, context, { ...s.fresh(),
          updatedAt: new Date(Date.parse(s.fresh().updatedAt) + 1_000).toISOString() })
      } else await s.prisma.task.update({ where: { id: s.task.id }, data: { title: 'New local edit' } })
    } finally { resume.release() }
    const result = await pending
    assert.equal('error' in result && result.error, 'SOURCE_REJECTED')
    assert.deepEqual(s.effects, ['started'])
    if (intervening === 'local-edit') assert.equal((await s.prisma.task.findUniqueOrThrow({
      where: { id: s.task.id } })).title, 'New local edit')
    const actorEvents = await s.prisma.taskEvent.findMany({ where: { taskId: s.task.id,
      eventType: 'column_entered' } })
    assert.equal(actorEvents.filter(row => (row.payload as { by: string }).by === s.user.id).length, 1)
  })
}

dbTest('inbound waits over one second refresh standing outside locks and complete without failing the page', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const context = await sourceContext(s)
  const entered = barrier()
  const resume = barrier()
  t.after(resume.release)
  const holder = s.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
    entered.release(); await resume.promise
  }, { timeout: 10_000 })
  await entered.promise
  let reads = 0
  const observed = s.prisma.$extends({ query: { boardSource: { async findUnique({ args, query }) {
    reads += 1
    return query(args)
  } } } }) as unknown as PrismaClient
  const pending = applyInboundItem(observed, context, { ...s.fresh(), stateId: 'started', stateName: 'In Progress' })
  try { await delay(1_250) } finally { resume.release() }
  await holder
  assert.equal((await pending).applied, 'updated')
  assert.ok(reads >= 4, 'fresh owner preparation is repeated after releasing the timed-out transaction')
  assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId,
    'started')
  assert.deepEqual(s.effects, [])
})

dbTest('one page refreshes its expired roster and refuses revoked owner standing on the next item', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const context = await sourceContext(s)
  let rosters = 0
  const observed = s.prisma.$extends({ query: { teamMember: { async findMany({ args, query }) {
    if (!args.where?.userId) rosters += 1
    return query(args)
  } } } }) as unknown as PrismaClient
  const apply = createInboundItemApplier(observed, context)
  await apply(s.fresh())
  assert.equal(rosters, 1)
  await delay(1_100)
  await apply(s.fresh())
  assert.equal(rosters, 2)
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(apply(s.fresh()), /LINEAR_OWNER_ACCESS_REVOKED/)
})

dbTest('exhausted source contention is a bounded transient refusal with no locks or provider mutation', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  await assert.rejects(waitForLinearSourceRetry(s.prisma, s.source.id, { code: '55P03' },
    Date.now() - LINEAR_SOURCE_RETRY_WINDOW_MS), LinearSourceContentionError)
  await s.prisma.project.update({ where: { id: s.project.id }, data: { name: 'Still available' } })
  assert.deepEqual(s.effects, [])
  assert.equal((await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })).healthState, 'active')
})

dbTest('two normal moves complete through source contention while unrelated project work remains writable', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const task = await s.prisma.task.create({ data: { organizationId: s.org.id, projectId: s.project.id,
    boardId: s.board.id, title: 'Second issue', status: 'inbox' } })
  await s.prisma.taskExternalLink.create({ data: { taskId: task.id, organizationId: s.org.id,
    sourceId: s.source.id, externalId: 'second', externalKey: 'KM-2', externalUrl: 'https://linear.app/second',
    remoteProjectKnown: true, remoteProjectId: null, remoteStateId: 'todo' } })
  const todo = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'Todo' } })
  await s.prisma.taskBoardPlacement.create({ data: { taskId: task.id, sourceId: s.source.id,
    boardId: s.board.id, columnId: todo.id, position: 1 } })
  const firstEntered = barrier()
  const firstResume = barrier()
  const contended = barrier()
  let first = true
  const observed = s.prisma.$extends({ query: {
    taskBoardPlacement: { async findMany({ args, query }) {
      if (first) { first = false; firstEntered.release(); await firstResume.promise }
      return query(args)
    } }, async $queryRaw({ args, query }) {
      try { return await query(args) } catch (cause) {
        if (JSON.stringify(args).includes('NOWAIT')) contended.release()
        throw cause
      }
    },
  } }) as unknown as PrismaClient
  const firstWrite = createBoardSourceWriteBack({ prisma: observed, encryptionSecret: secret,
    resolveAdapter: () => s.adapter as BoardSourceAdapter })
  const started = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  const move = (prisma: PrismaClient, taskId: string, writeBack: typeof s.writeBack) =>
    moveProjectTaskToColumn(prisma, { taskId, organizationId: s.org.id, actorId: s.user.id,
      actorContext: s.actorContext, columnId: started.id, origin: { kind: 'session' } }, writeBack)
  const a = move(observed, s.task.id, firstWrite)
  await firstEntered.promise
  const secondEntered = barrier()
  const secondResume = barrier()
  t.after(firstResume.release)
  t.after(secondResume.release)
  let secondFresh = { ...s.fresh(), externalId: 'second', externalKey: 'KM-2', title: task.title!,
    stateId: 'todo', stateName: 'Todo' }
  let effects = 0
  const secondAdapter = { ...s.adapter, fetchItems: async () => [secondFresh],
    applyChange: async (_ctx, _container, _issue, _change, options) => {
      secondEntered.release(); await secondResume.promise
      await options?.beforeEffect?.()
      effects += 1
      secondFresh = { ...secondFresh, stateId: 'started', stateName: 'In Progress' }
      return secondFresh
    } } satisfies Pick<BoardSourceAdapter, 'provider' | 'describeContainer' | 'fetchItems' | 'applyChange'>
  const secondWrite = createBoardSourceWriteBack({ prisma: s.prisma, encryptionSecret: secret,
    resolveAdapter: () => secondAdapter as BoardSourceAdapter })
  const b = move(s.prisma, task.id, secondWrite)
  await secondEntered.promise
  firstResume.release()
  await Promise.race([contended.promise, delay(2_000).then(() => { throw new Error('Missing source overlap') })])
  await s.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT set_config('lock_timeout', '500ms', true)`
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
    await tx.project.update({ where: { id: s.project.id }, data: { name: 'Concurrent native work' } })
  })
  secondResume.release()
  assert.equal('error' in await a, false)
  assert.equal('error' in await b, false)
  assert.deepEqual(s.effects, ['started'])
  assert.equal(effects, 1)
})

for (const failure of [new Error('LINEAR_SOURCE_CHANGED_RETRY'), new PreparedUoaReadExpired()]) {
  dbTest(`retryable preparation failure releases no locks and refreshes: ${failure.constructor.name}`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    const reader = createLinearSourceAuthorityReader(s.prisma, s.source.id)
    let reads = 0
    const prepare = async () => {
      reads += 1
      if (reads === 1) throw failure
      return reader()
    }
    const outcome = await applyInboundItem(s.prisma, await sourceContext(s),
      { ...s.fresh(), stateId: 'started', stateName: 'In Progress' }, prepare)
    assert.equal(outcome.applied, 'updated')
    assert.equal(reads, 2)
    assert.deepEqual(s.effects, [])
  })
}

dbTest('terminal own echo preserves work revocation and acknowledges the accepted effect without a task payload', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const context = await sourceContext(s)
  const entered = barrier()
  const resume = barrier()
  t.after(resume.release)
  let once = false
  const observed = s.prisma.$extends({ query: { taskBoardPlacement: { async findMany({ args, query }) {
    if (!once) { once = true; entered.release(); await resume.promise }
    return query(args)
  } } } }) as unknown as PrismaClient
  const writeBack = createBoardSourceWriteBack({ prisma: observed, encryptionSecret: secret,
    resolveAdapter: () => s.adapter as BoardSourceAdapter })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'Stable' } })
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: s.agent.id },
    tenant: { organizationId: s.org.id, teamId: s.team.id }, actionContext: { requestId: 'private-terminal' } })
  const pending = moveProjectTaskToColumn(observed, { taskId: s.task.id, organizationId: s.org.id,
    actorId: null, agentId: s.agent.id, unattended: true, actorContext, columnId: column.id,
    origin: { kind: 'agent', agentId: s.agent.id, runId: s.run.id } }, writeBack)
  await Promise.race([entered.promise, pending.then(result => { throw new Error(JSON.stringify(result)) })])
  try { await applyInboundItem(s.prisma, context, s.fresh()) } finally { resume.release() }
  assert.deepEqual(await pending, { error: 'SOURCE_REJECTED', code: 'LINEAR_CHANGE_ALREADY_RECONCILED',
    detail: 'Linear accepted and Nessie reconciled this change. Ticket work ended or access changed; do not repeat it.' })
  assert.deepEqual(s.effects, ['stable'])
  assert.notEqual((await s.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: s.work.id } })).status, 'active')
  const events = await s.prisma.taskEvent.findMany({ where: { taskId: s.task.id, eventType: 'column_entered' } })
  assert.equal(events.length, 1)
  assert.equal((events[0]!.payload as { by: string }).by, `agent:${s.agent.id}`)
})

dbTest('retry attempt exhaustion is typed and does not retry revoked authority', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const context = await sourceContext(s)
  let reads = 0
  await assert.rejects(applyInboundItem(s.prisma, context, s.fresh(), async () => {
    reads += 1
    throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
  }), LinearSourceContentionError)
  assert.equal(reads, 64)
  reads = 0
  await assert.rejects(applyInboundItem(s.prisma, context, s.fresh(), async () => {
    reads += 1
    throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }), /LINEAR_OWNER_ACCESS_REVOKED/)
  assert.equal(reads, 1)
  assert.deepEqual(s.effects, [])
})
