import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { BoardSourceAdapter } from '@nessie/board-sources'
import { sealSecret } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createBoardSourceWriteBack } from '../src/board-source-writeback.js'
import { moveProjectTaskToColumn } from '../src/project-task-move.js'
import { updateProjectTask } from '../src/project-task-update.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
import { fixture, secret, states } from './linear-managed-move-fixture.js'

dbTest('every distinct workflow ID moves exactly, including same-category releases and terminal columns', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  for (const [stateId] of states) {
    const result = await s.move(stateId, s.all.id)
    assert.equal('error' in result, false, JSON.stringify(result))
    const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
    const task = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
    assert.equal(link.remoteStateId, stateId)
    assert.equal(task.projectId, s.project.id)
    assert.equal(task.boardId, s.board.id)
    assert.equal(task.archivedAt, null, 'workflow terminality is not provider archival')
    for (const boardId of [s.board.id, s.all.id]) {
      const pin = await s.prisma.taskBoardPlacement.findUniqueOrThrow({ where: {
        taskId_boardId: { taskId: s.task.id, boardId } }, include: { column: true } })
      assert.deepEqual(pin.column.stateBindings, [{ sourceId: s.source.id, externalStateId: stateId }])
    }
  }
  assert.deepEqual(s.effects, states.map(row => row[0]))
  const events = await s.prisma.taskEvent.findMany({ where: { taskId: s.task.id, eventType: 'column_entered' } })
  assert.equal(events.length, states.length)
  const homeColumns = await s.prisma.boardColumn.findMany({ where: { boardId: s.board.id }, select: { id: true } })
  assert.ok(events.every(event => homeColumns.some(column =>
    column.id === (event.payload as { toColumnId: string }).toColumnId)))
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).status, 'cancelled')
})

dbTest('retired, foreign and archived targets refuse before effects; readonly and fresh route failures keep state', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const foreign = await s.prisma.board.create({ data: { organizationId: s.org.id,
    projectId: s.project.id, name: 'Native board', position: 9 } })
  const foreignColumn = await s.prisma.boardColumn.create({ data: { boardId: foreign.id,
    organizationId: s.org.id, name: 'Forged managed target', category: 'done', position: 0,
    stateBindings: [{ sourceId: s.source.id, externalStateId: 'stable' }] } })
  assert.ok('error' in await moveProjectTaskToColumn(s.prisma, { taskId: s.task.id,
    organizationId: s.org.id, actorId: s.user.id, actorContext: s.actorContext,
    columnId: foreignColumn.id }, s.writeBack))
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'Stable' } })
  await s.prisma.boardColumn.update({ where: { id: column.id }, data: { sourceStateRetired: true } })
  assert.ok('error' in await s.move('stable'))
  await s.prisma.boardColumn.update({ where: { id: column.id }, data: { sourceStateRetired: false } })
  await s.prisma.task.update({ where: { id: s.task.id }, data: { archivedAt: new Date() } })
  assert.ok('error' in await s.move('stable'))
  await s.prisma.task.update({ where: { id: s.task.id }, data: { archivedAt: null } })
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { writeMode: 'read_only' } })
  assert.ok('error' in await s.move('stable'))
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { writeMode: 'read_write' } })
  s.setFresh({ ...s.fresh(), externalProjectId: undefined })
  assert.ok('error' in await s.move('stable'))
  s.setFresh({ ...s.fresh(), externalProjectId: 'changed-project' })
  assert.ok('error' in await s.move('stable'))
  s.setFresh({ ...s.fresh(), externalProjectId: null, providerArchived: true })
  assert.ok('error' in await s.move('stable'))
  assert.deepEqual(s.effects, [])
  assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId, 'todo')
})

dbTest('a cross-project All move keeps the canonical home and denies lost destination or selected-team access', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const project = await s.prisma.project.create({ data: { organizationId: s.org.id,
    teamId: s.team.id, name: 'Aggregate only' } })
  await s.prisma.projectMember.create({ data: { projectId: project.id, userId: s.user.id, role: 'member' } })
  await s.prisma.board.update({ where: { id: s.all.id }, data: { projectId: project.id } })
  assert.equal('error' in await s.move('started', s.all.id), false)
  const task = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
  assert.equal(task.projectId, s.project.id)
  assert.equal(task.boardId, s.board.id)
  assert.equal(task.assigneeAgentId, s.agent.id, 'same-home synchronization keeps the actual worker')
  await s.prisma.projectMember.delete({ where: { projectId_userId: { projectId: project.id, userId: s.user.id } } })
  assert.ok('error' in await s.move('review', s.all.id))
  await s.prisma.projectMember.create({ data: { projectId: project.id, userId: s.user.id, role: 'member' } })
  const wrongTeam = AuthorizedActionContextSchema.parse({ ...s.actorContext,
    tenant: { ...s.actorContext.tenant, teamId: s.org.id } })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.all.id, name: 'In Review' } })
  assert.ok('error' in await moveProjectTaskToColumn(s.prisma, { taskId: s.task.id, organizationId: s.org.id,
    actorId: s.user.id, actorContext: wrongTeam, columnId: column.id }, s.writeBack))
  assert.deepEqual(s.effects, ['started'])
})

dbTest('authority revoked immediately before mutation refuses without a provider effect or local move', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  s.beforeEffect(async () => {
    await s.prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  })
  assert.ok('error' in await s.move('started'))
  assert.deepEqual(s.effects, [])
  assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId, 'todo')
})

dbTest('managed mapped edits share the route fence, preserve order/worker, and refuse category-only writes', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  await s.prisma.taskBoardPlacement.updateMany({ where: { taskId: s.task.id }, data: { position: 7 } })
  const edit = () => updateProjectTask(s.prisma, { taskId: s.task.id, organizationId: s.org.id,
    actorId: s.user.id, actorContext: s.actorContext, fields: { title: 'Provider-confirmed title' } }, s.writeBack)
  assert.equal('error' in await edit(), false)
  const task = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
  assert.equal(task.title, 'Provider-confirmed title')
  assert.equal(task.assigneeAgentId, s.agent.id)
  assert.deepEqual((await s.prisma.taskBoardPlacement.findMany({ where: { taskId: s.task.id } }))
    .map(pin => pin.position), [7, 7])
  assert.ok(await s.writeBack.apply({ taskId: s.task.id, change: {}, category: 'done' }))
  assert.deepEqual(s.effects, ['fields'])
  s.setFresh({ ...s.fresh(), externalProjectId: 'moved-in-linear' })
  assert.equal('error' in await edit(), true)
  assert.deepEqual(s.effects, ['fields'])
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).title, 'Provider-confirmed title')
})

for (const change of ['revoked', 'rotated', 'repointed'] as const) {
  dbTest(`a ${change} connection cannot drive an effect with the captured credential`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    let writeBack = s.writeBack
    if (change === 'repointed') {
      const replacement = await s.prisma.boardSourceConnection.create({ data: { organizationId: s.org.id,
        ownerUserId: s.user.id, provider: 'linear', externalAccountId: 'replacement-account',
        externalTenantId: s.connection.externalTenantId, authMethod: 'api_key', credential: { create: {
          accessTokenCiphertext: sealSecret(secret, 'replacement-key', 'board-source.credential') } } } })
      let switched = false
      const racing = s.prisma.$extends({ query: { boardSourceConnection: { async findUnique({ args, query }) {
        const result = await query(args)
        if (!switched) {
          switched = true
          await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { connectionId: replacement.id } })
        }
        return result
      } } } }) as unknown as PrismaClient
      writeBack = createBoardSourceWriteBack({ prisma: racing, encryptionSecret: secret,
        resolveAdapter: () => s.adapter as BoardSourceAdapter })
    } else s.beforeEffect(async () => {
      if (change === 'revoked') {
        await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { status: 'revoked' } })
      } else await s.prisma.boardSourceConnectionCredential.update({ where: { connectionId: s.connection.id }, data: {
        accessTokenCiphertext: sealSecret(secret, 'new-key', 'board-source.credential') } })
    })
    const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
    const result = await moveProjectTaskToColumn(s.prisma, { taskId: s.task.id, organizationId: s.org.id,
      actorId: s.user.id, actorContext: s.actorContext, columnId: column.id }, writeBack)
    assert.equal('error' in result && result.error, 'SOURCE_REJECTED')
    assert.deepEqual(s.effects, [])
    assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId, 'todo')
  })
}

const barrier = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

dbTest('slow provider preflight holds no project or target-pool locks', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const entered = barrier()
  const resume = barrier()
  t.after(resume.release)
  const other = await s.prisma.task.create({ data: { organizationId: s.org.id, projectId: s.project.id,
    boardId: s.board.id, title: 'Unrelated work', status: 'in_progress' } })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  await s.prisma.taskExternalLink.create({ data: { organizationId: s.org.id, sourceId: s.source.id,
    taskId: other.id, externalId: 'unrelated-work', externalKey: 'KM-2', externalUrl: 'https://linear.app/other',
    remoteProjectKnown: true, remoteProjectId: null, remoteStateId: 'started' } })
  await s.prisma.taskBoardPlacement.create({ data: { taskId: other.id, boardId: s.board.id,
    sourceId: s.source.id, columnId: column.id, position: 0 } })
  s.beforeEffect(async () => { entered.release(); await resume.promise })
  const pending = s.move('started')
  await entered.promise
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      s.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${other.id}::uuid FOR NO KEY UPDATE`
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
        await tx.task.update({ where: { id: other.id }, data: { title: 'Concurrent unrelated change' } })
      }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Broad lock held')), 2_000) }),
    ])
  } finally { clearTimeout(timer); resume.release() }
  assert.equal('error' in await pending, false)
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: other.id } })).title,
    'Concurrent unrelated change')
})

for (const kind of ['state', 'metadata'] as const) {
  dbTest(`lost ${kind} effect response retries by fresh absolute values without a second mutation`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    let lost = false
    s.afterEffect(async () => { if (!lost) { lost = true; throw new Error('Synthetic response lost') } })
    const change = () => kind === 'state' ? s.move('started') : updateProjectTask(s.prisma, {
      taskId: s.task.id, organizationId: s.org.id, actorId: s.user.id, actorContext: s.actorContext,
      fields: { title: 'Accepted metadata' } }, s.writeBack)
    assert.ok('error' in await change())
    assert.equal(s.effects.length, 1)
    assert.equal('error' in await change(), false)
    assert.equal(s.effects.length, 1, 'an uncertain accepted mutation is read back, never blindly repeated')
    const task = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
    assert.equal(kind === 'state' ? task.status : task.title, kind === 'state' ? 'in_progress' : 'Accepted metadata')
  })
}

dbTest('provider success then local apply failure leaves ordinary polling able to recover', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const { applyInboundItem, parseFieldMappings, parseStateMapping } = await import('../src/board-source-apply.js')
  const before = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  const failing = s.prisma.$extends({ query: { task: { async update({ args, query }) {
    if (args.where.id === s.task.id && args.data.status === 'in_progress') throw new Error('Synthetic local failure')
    return query(args)
  } } } }) as unknown as PrismaClient
  const writeBack = createBoardSourceWriteBack({ prisma: failing, encryptionSecret: secret,
    resolveAdapter: () => s.adapter as BoardSourceAdapter })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  assert.ok('error' in await moveProjectTaskToColumn(failing, { taskId: s.task.id, organizationId: s.org.id,
    actorId: s.user.id, actorContext: s.actorContext, columnId: column.id }, writeBack))
  const failed = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  assert.equal(failed.outboundFingerprint, before.outboundFingerprint)
  assert.equal(failed.lastOutboundAt?.getTime(), before.lastOutboundAt?.getTime())
  const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  await applyInboundItem(s.prisma, { ...source, stateMapping: parseStateMapping(source.stateMapping),
    fieldMappings: parseFieldMappings(source.fieldMappings), identityByExternalUserId: new Map() }, s.fresh())
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).status, 'in_progress')
  assert.equal(s.effects.length, 1)
})


for (const intervening of ['outbound', 'inbound'] as const) {
  dbTest(`newer ${intervening} between phases supersedes an echo with equal timestamps`, async t => {
    const s = await fixture()
    t.after(s.cleanup)
    const entered = barrier()
    const resume = barrier()
    t.after(resume.release)
    let once = false
    const delayed = s.prisma.$extends({ query: { taskBoardPlacement: { async findMany({ args, query }) {
      if (!once) { once = true; entered.release(); await resume.promise }
      return query(args)
    } } } }) as unknown as PrismaClient
    const writeBack = createBoardSourceWriteBack({ prisma: delayed, encryptionSecret: secret,
      resolveAdapter: () => s.adapter as BoardSourceAdapter })
    const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
    const pending = moveProjectTaskToColumn(delayed, { taskId: s.task.id, organizationId: s.org.id,
      actorId: s.user.id, actorContext: s.actorContext, columnId: column.id }, writeBack)
    await entered.promise // A1 committed; A2 has not acquired broad locks.
    try {
      if (intervening === 'outbound') assert.equal('error' in await s.move('review'), false)
      else {
        const { applyInboundItem, parseFieldMappings, parseStateMapping } = await import('../src/board-source-apply.js')
        const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
        s.setFresh({ ...s.fresh(), stateId: 'review', stateName: 'In Review' }) // unchanged provider timestamp
        await applyInboundItem(s.prisma, { ...source, stateMapping: parseStateMapping(source.stateMapping),
          fieldMappings: parseFieldMappings(source.fieldMappings), identityByExternalUserId: new Map() }, s.fresh())
      }
    } finally { resume.release() }
    const result = await pending
    assert.equal('error' in result && result.error, 'SOURCE_REJECTED')
    assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId,
      'review', 'older phase2 cannot regress the provider-confirmed newer workflow')
    assert.equal(s.effects.length, intervening === 'outbound' ? 2 : 1)
  })
}

dbTest('post-effect credential revocation refuses apply and preserves recovery', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const before = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  s.afterEffect(async () => {
    await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { status: 'revoked' } })
  })
  assert.ok('error' in await s.move('started'))
  assert.equal(s.effects.length, 1)
  const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  assert.equal(link.remoteStateId, 'todo')
  assert.equal(link.outboundFingerprint, before.outboundFingerprint)
})


dbTest('delayed project lock expires prepared standing, releases locks and refreshes without another effect', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const resume = barrier()
  t.after(resume.release)
  let ownerSnapshots = 0
  let holder: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const observed = s.prisma.$extends({ query: { boardSource: { async findUniqueOrThrow({ args, query }) {
    const result = await query(args)
    if (!args.include?.connection) return result
    ownerSnapshots += 1
    if (ownerSnapshots === 1) {
      const held = barrier()
      holder = s.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
        held.release(); await resume.promise
      }, { timeout: 10_000 })
      await held.promise // Structural discovery finished; delay only the fresh snapshot's locks.
      timer = setTimeout(resume.release, 1_100)
    }
    return result
  } } } }) as unknown as PrismaClient
  const writeBack = createBoardSourceWriteBack({ prisma: observed, encryptionSecret: secret,
    resolveAdapter: () => s.adapter as BoardSourceAdapter })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  try {
    const result = await moveProjectTaskToColumn(observed, { taskId: s.task.id, organizationId: s.org.id,
      actorId: s.user.id, actorContext: s.actorContext, columnId: column.id }, writeBack)
    assert.equal('error' in result, false, JSON.stringify(result))
    assert.ok(ownerSnapshots >= 2, 'expired first snapshot releases its transaction before renewed standing')
    assert.deepEqual(s.effects, ['started'])
  } finally { clearTimeout(timer); resume.release(); await holder }
})

dbTest('slow ordering discovery precedes fresh authority and reconciles one accepted effect', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  let delayed = false
  const observed = s.prisma.$extends({ query: { taskBoardPlacement: { async findMany({ args, query }) {
    const rows = await query(args)
    if (!delayed) {
      delayed = true
      await new Promise(resolve => setTimeout(resolve, 1_100))
    }
    return rows
  } } } }) as unknown as PrismaClient
  const writeBack = createBoardSourceWriteBack({ prisma: observed, encryptionSecret: secret,
    resolveAdapter: () => s.adapter as BoardSourceAdapter })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  const result = await moveProjectTaskToColumn(observed, { taskId: s.task.id, organizationId: s.org.id,
    actorId: s.user.id, actorContext: s.actorContext, columnId: column.id }, writeBack)
  assert.equal('error' in result, false, JSON.stringify(result))
  assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId, 'started')
  assert.deepEqual(s.effects, ['started'], 'preparation latency never repeats the accepted provider mutation')
})

dbTest('a target retired after the provider effect refuses at the shared writer boundary without local apply', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const before = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  const placements = await s.prisma.taskBoardPlacement.findMany({ where: { taskId: s.task.id }, orderBy: { boardId: 'asc' } })
  const eventCount = await s.prisma.taskEvent.count({ where: { taskId: s.task.id } })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
  s.afterEffect(async () => {
    await s.prisma.boardColumn.update({ where: { id: column.id }, data: { sourceStateRetired: true } })
  })
  const result = await s.move('started')
  assert.equal('error' in result && result.error, 'SOURCE_REJECTED')
  assert.equal('code' in result && result.code, 'INVALID_MANAGED_STATE')
  const after = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  assert.equal(after.remoteStateId, before.remoteStateId)
  assert.equal(after.outboundFingerprint, before.outboundFingerprint)
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).status, s.task.status)
  assert.deepEqual(await s.prisma.taskBoardPlacement.findMany({ where: { taskId: s.task.id },
    orderBy: { boardId: 'asc' } }), placements)
  assert.equal(await s.prisma.taskEvent.count({ where: { taskId: s.task.id } }), eventCount)
  assert.deepEqual(s.effects, ['started'], 'the accepted provider effect remains recorded for ordinary recovery')
})

dbTest('uncertain newer dispatch durably supersedes an older echo, then ordinary polling recovers without another effect',
  async t => {
    const s = await fixture()
    t.after(s.cleanup)
    const entered = barrier()
    const resume = barrier()
    t.after(resume.release)
    let once = false
    const delayed = s.prisma.$extends({ query: { taskBoardPlacement: { async findMany({ args, query }) {
      if (!once) { once = true; entered.release(); await resume.promise }
      return query(args)
    } } } }) as unknown as PrismaClient
    const writeBack = createBoardSourceWriteBack({ prisma: delayed, encryptionSecret: secret,
      resolveAdapter: () => s.adapter as BoardSourceAdapter })
    const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id, name: 'In Progress' } })
    const pending = moveProjectTaskToColumn(delayed, { taskId: s.task.id, organizationId: s.org.id,
      actorId: s.user.id, actorContext: s.actorContext, columnId: column.id }, writeBack)
    await entered.promise
    try {
      s.afterEffect(async () => { throw new Error('Newer accepted response lost') })
      assert.ok('error' in await s.move('review'))
    } finally { resume.release() }
    const result = await pending
    assert.equal('error' in result && result.error, 'SOURCE_REJECTED')
    const { applyInboundItem, parseFieldMappings, parseStateMapping } = await import('../src/board-source-apply.js')
    const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    await applyInboundItem(s.prisma, { ...source, stateMapping: parseStateMapping(source.stateMapping),
      fieldMappings: parseFieldMappings(source.fieldMappings), identityByExternalUserId: new Map() }, s.fresh())
    assert.equal((await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })).remoteStateId,
      'review')
    assert.deepEqual(s.effects, ['started', 'review'])
  })

dbTest('busy provider source retries different-ticket activity without a project lock convoy',
  { timeout: 60_000 }, async t => {
  const s = await fixture()
  t.after(s.cleanup)
  const { withSourceActivityTask } = await import('../src/board-source-activity-authority.js')
  const other = await s.prisma.task.create({ data: { organizationId: s.org.id, projectId: s.project.id,
    boardId: s.board.id, title: 'Other mirrored ticket' } })
  await s.prisma.taskExternalLink.create({ data: { organizationId: s.org.id, sourceId: s.source.id,
    taskId: other.id, externalId: 'other', externalKey: 'KM-2', externalUrl: 'https://linear.app/other',
    remoteProjectKnown: true, remoteProjectId: null, remoteStateId: 'todo' } })
  const entered = barrier()
  const resume = barrier()
  t.after(resume.release)
  s.beforeEffect(async () => { entered.release(); await resume.promise })
  const pending = s.move('started')
  await entered.promise
  const contended = barrier()
  const observed = s.prisma.$extends({ query: { async $queryRaw({ args, query }) {
    try { return await query(args) } catch (cause) {
      if (JSON.stringify(args).includes('NOWAIT')) contended.release()
      throw cause
    }
  } } }) as unknown as PrismaClient
  const activity = withSourceActivityTask(observed, s.source, other.id, async () => 'applied')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([contended.promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Activity did not reach NOWAIT contention')), 2_000)
    })])
    clearTimeout(timer)
    // Source fencing must permit unrelated new mirror FK key-share locks too.
    const { applyInboundItem, parseFieldMappings, parseStateMapping } = await import('../src/board-source-apply.js')
    const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    // Measure lock contention, not authority preparation or transport duration.
    // Inbound applies enforce a 750ms PostgreSQL lock timeout and must finish
    // while the provider barrier is still held, including the new mirror's FKs.
    await applyInboundItem(s.prisma, { ...source, stateMapping: parseStateMapping(source.stateMapping),
      fieldMappings: parseFieldMappings(source.fieldMappings), identityByExternalUserId: new Map() },
    { ...s.fresh(), externalId: 'new-independent-issue', externalKey: 'KM-3' })
    await s.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', '500ms', true)`
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
      await tx.project.update({ where: { id: s.project.id }, data: { name: 'No indirect convoy' } })
    })
  } finally { clearTimeout(timer); resume.release() }
  assert.equal('error' in await pending, false)
  assert.equal(await activity, 'applied')
})
