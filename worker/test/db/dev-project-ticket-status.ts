import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DEV_SECTION_SCOPE } from '@nessie/runtime'
import { runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import { move, newTask, seedTicketWork, ticketWorkInteractiveTurn } from './ticket-work-fixture.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

export async function checkProjectTicketStatus(parent: Parent) {
  const { prisma } = parent
  const seed = await seedTicketWork(prisma)
  const { agentId, editorId, outsiderId, organizationId, teamId, projectId, channelId, triggerId } = seed
  try {
    await prisma.channelMember.create({ data: { channelId, userId: editorId } })
    const f = await coordinationFixture(parent, seed, 'ordinary')
    const skipped = await newTask(prisma, seed)
    const hidden = await newTask(prisma, seed)
    await move(prisma, seed, skipped.id, seed.columns.inProgress)
    await prisma.task.updateMany({ where: { id: { in: [skipped.id, f.task.id] } },
      data: { status: 'review', assigneeAgentId: agentId, ownerUserId: editorId } })
    await prisma.task.update({ where: { id: hidden.id }, data: { status: 'in_progress', assigneeUserId: editorId } })
    await prisma.agentTriggerDelivery.create({ data: { triggerId, dedupeKey: randomUUID(),
      status: 'skipped', source: 'pickup', payload: { taskId: skipped.id, taskEventId: randomUUID(),
        eventType: 'column_entered', originKind: 'token', outcome: 'skipped', skipReason: 'token_origin' } } })
    const setup = async (userId = editorId) => ({ ...await ticketWorkInteractiveTurn(prisma, seed, f.ctx, userId),
      resolvedBuiltinToolIds: new Set(['dev_thread_read', 'dev_t3_readiness', 'ticket_read']) })
    const args = { projectId, ticketStatus: true }
    const calls = f.calls.length
    const status = async (turn: Parent, extra = {}, routes = f.routes) => {
      const reply = await runDevT3Readiness(turn, { ...args, ...extra },
        async () => { throw new Error('Setup status must not connect to T3') }, routes)
      return JSON.parse(reply.outputPreview!)
    }
    const turn = await setup()
    const result = await status(turn)
    assert.equal(result.statusOnly, true)
    assert.equal(result.tickets.length, 2)
    const [started] = result.tickets.filter((t: { activeWork: boolean }) => t.activeWork)
    assert.equal(started.taskId, f.task.id)
    assert.equal(started.writers.length, 1)
    assert.ok(!('runNowOffered' in started))
    const tail = await status(await setup(), { after: result.tickets.at(-1).taskId })
    assert.deepEqual(tail.tickets, [])
    assert.deepEqual(Object.keys(started.writers[0]).sort(),
      ['archived', 'checkedAt', 'pullRequest', 'released', 'settled', 'state'])
    assert.ok(result.tickets.some((t: { taskId: string; lastSkip?: string }) =>
      t.taskId === skipped.id && t.lastSkip === 'token_origin'))
    const skippedRow = (report: typeof result) =>
      report.tickets.find((t: { taskId: string }) => t.taskId === skipped.id)
    const original = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
    const config = { ...original.config as object, onAssignment: true }
    await prisma.task.update({ where: { id: skipped.id }, data: { assignmentTriggerIds: [triggerId], typeId: null } })
    await prisma.agentTrigger.update({ where: { id: triggerId }, data: { config: { ...config, typeIds: [randomUUID()] } } })
    const restricted = skippedRow(await status(await setup()))
    assert.equal(restricted.lastSkip, 'token_origin')
    assert.equal(restricted.runNowOffered, false)
    await prisma.agentTrigger.update({ where: { id: triggerId }, data: { config } })
    const offered = skippedRow(await status(await setup()))
    assert.equal(offered.lastSkip, 'token_origin')
    assert.equal(offered.runNowOffered, true)
    assert.ok(!JSON.stringify(offered).includes(triggerId))
    await prisma.agentTrigger.update({ where: { id: triggerId }, data: { config: original.config as object } })
    for (const id of [f.sessionId, f.environmentId, f.work.id, hidden.id, f.task.title, triggerId]) {
      assert.ok(!JSON.stringify(result).includes(id))
    }
    assert.ok(turn.consumedSources!.list().some(scope => scope.scopeType === DEV_SECTION_SCOPE))
    assert.ok(turn.consumedSources!.list().some(scope => scope.scopeType === 'user' && scope.scopeId === editorId))
    assert.ok(turn.consumedSources!.list().some(scope => scope.scopeType === 'project' && scope.scopeId === projectId))
    assert.ok(turn.consumedSources!.hostOutputScopes().length)
    await assert.rejects(runDevThread('dev_thread_read', { references: true }, turn), /ticketStatus/)
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: f.sessionId }, turn, f.connect, f.routes))
    assert.equal((await status(f.ctx)).state, 'ticket_run_unsupported')
    await assert.rejects(status(turn, { environmentId: f.environmentId }))
    await assert.rejects(status(turn, { projectId: randomUUID() }))
    const denied = await setup()
    denied.resolvedBuiltinToolIds.delete('dev_thread_read')
    await assert.rejects(status(denied))
    const unbound = await status(await setup(), {}, async () => [])
    assert.ok(unbound.tickets.every((t: { writers?: unknown[] }) => !t.writers?.length))

    // A second editor can read this board but cannot use the first editor's T3 registration.
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    await prisma.projectMember.create({ data: { projectId, userId: outsiderId } })
    await prisma.channelMember.create({ data: { channelId, userId: outsiderId } })
    await assert.rejects(status(await setup(outsiderId)), /requires current project/)
    const added: string[] = []
    for (let i = 0; i < 7; i++) added.push((await newTask(prisma, seed)).id)
    const extra = { id: { in: added } }
    await prisma.task.updateMany({ where: extra, data: { status: 'assigned', assigneeAgentId: agentId } })
    const first = await status(await setup())
    assert.equal(first.tickets.length, 8)
    assert.equal(first.after, first.tickets.at(-1).taskId)
    const rest = await status(await setup(), { after: first.after })
    assert.equal(rest.tickets.length, 1)
    assert.equal(rest.after, undefined)
    assert.deepEqual([...first.tickets, ...rest.tickets].map(t => t.taskId), [...added, f.task.id, skipped.id].sort())
    const other = await prisma.agent.create({ data: { organizationId, teamId, name: 'Different coordinator' } })
    const rule = await prisma.agentTrigger.create({ data: { agentId: other.id, type: 'ticket_changed',
      scopeProjectId: projectId, scopeBoardId: seed.boardId, targetChannelId: channelId } })
    const otherTask = first.tickets.find((t: { taskId: string }) => added.includes(t.taskId))
    await prisma.agentTriggerDelivery.create({ data: { triggerId: rule.id, dedupeKey: randomUUID(),
      status: 'skipped', source: 'pickup', payload: { taskId: otherTask.taskId, taskEventId: randomUUID(),
        eventType: 'column_entered', originKind: 'agent', outcome: 'skipped', skipReason: 'agent_origin' } } })
    const otherPage = await status(await setup())
    assert.equal(otherPage.tickets.find((t: { taskId: string }) => t.taskId === otherTask.taskId).lastSkip, null)
    await prisma.task.updateMany({ where: extra, data: { status: 'inbox', assigneeAgentId: null } })

    const skipOf = (report: typeof result) =>
      report.tickets.find((t: { taskId: string }) => t.taskId === skipped.id).lastSkip
    // Revoke after the editor-only skip has been read, regardless of the two tasks' UUID order.
    let revokedAfterRead = false
    const raced = prisma.$extends({ query: { agentTrigger: { async count({ args, query }) {
      const count = await query(args)
      if (!revokedAfterRead && args.where?.id === triggerId && args.where.agentId === agentId
        && args.where.scopeProjectId === projectId) {
        assert.equal(count, 1)
        const removed = await prisma.projectMember.deleteMany({ where: { projectId, userId: editorId } })
        assert.equal(removed.count, 1)
        revokedAfterRead = true
      }
      return count
    } } } }) as unknown as typeof prisma
    await assert.rejects(status({ ...await setup(), prisma: raced }), /requires current project/)
    assert.equal(revokedAfterRead, true)
    // A fresh request still reads the public assignment but has no board-edit details.
    const readOnly = await status(await setup())
    assert.equal(skipOf(readOnly), null)
    assert.ok(!('runNowOffered' in skippedRow(readOnly)))
    await prisma.projectMember.create({ data: { projectId, userId: editorId } })

    const env = await prisma.devEnvironment.findUniqueOrThrow({ where: { id: f.environmentId } })
    assert.ok(env.instanceId)
    const bound = await setup()
    const externalOrgId = randomUUID()
    const externalTeamId = randomUUID()
    const uoaSub = randomUUID()
    await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId } })
    await prisma.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId } })
    await prisma.user.update({ where: { id: editorId }, data: { uoaSub, email: null, displayName: null,
      avatarUrl: null, passwordHash: null } })
    const authority = await createUoaWorkerAuthorityFixture(prisma, { organizationId, teamId,
      externalOrganizationId: externalOrgId, externalTeamId, users: [{ id: editorId, uoaSub }] })
    try {
      const actor = bound.actorContext
      bound.actorContext = await authority.prepare({ ...actor,
        actionContext: { ...actor.actionContext, uoaIdentity: authority.identity(editorId) } })
      assert.equal(skipOf(await status(bound)), 'token_origin')
    } finally {
      await authority.cleanup()
      await prisma.team.update({ where: { id: teamId }, data: { externalOrgId: null, externalTeamId: null } })
      await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId: null } })
      await prisma.user.update({ where: { id: editorId }, data: { uoaSub: null } })
    }
    const withdraw = async () => {
      await prisma.toolRegistryEntry.updateMany({ where: { mcpInstanceId: env.instanceId }, data: { enabled: false } })
      return f.routes()
    }
    await assert.rejects(status(await setup(), {}, withdraw))
    await assert.rejects(status(await setup()))
    assert.equal(f.calls.length, calls)
  } finally {
    await seed.cleanup()
  }
}
