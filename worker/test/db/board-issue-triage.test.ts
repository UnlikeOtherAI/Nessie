import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { BOARD_ISSUE_TRIAGE_TOOLS, InternalEventDeliveryPayloadSchema, parseOrganizationId } from '@nessie/schemas'
import { deleteBoardSource, recordInboundItemEvents } from '@nessie/team-admin'

import { dispatchBoardIssueArrived } from '../../src/control/board-issue-arrived.js'
import { runAgentTriggerCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runAgentTriggerListTool, runAgentTriggerUpdateTool } from '../../src/run/pa-tools/agent-lifecycle.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('CTO configures its arrival trigger in a real DM; arrivals dedupe and backlog stays idle', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${s.organizationId}
      OR payload->'actorContext'->'tenant'->>'organizationId' = ${s.organizationId}
      OR payload->>'triggerId' IN (SELECT id::text FROM agent_triggers WHERE agent_id = ${s.ctoId}::uuid)`)
    await s.cleanup()
    await prisma.$disconnect()
  })
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  await prisma.agent.update({ where: { id: s.ctoId }, data: {
    toolPolicy: { project_operator: true, ...Object.fromEntries(BOARD_ISSUE_TRIAGE_TOOLS.map((id) => [id, true])) },
  } })
  const connection = await prisma.boardSourceConnection.create({ data: {
    organizationId: s.organizationId, ownerUserId: s.ownerId, provider: 'github',
    externalAccountId: randomUUID(), selectedTeamId: s.teamId,
  } })
  const source = await prisma.boardSource.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, boardId: s.boardId,
    connectionId: connection.id, createdByUserId: s.ownerId, provider: 'github',
    name: 'Kelpie', container: { kind: 'repository', owner: 'example', repo: 'kelpie' },
    containerKey: 'example/kelpie', writeMode: 'read_write',
  } })
  const context = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  const request = {
    agentId: s.ctoId, type: 'event', name: 'Triage new Kelpie issues', targetChannelId: s.engId,
    config: { event: 'board.issue_arrived', projectId: s.projectId, sourceId: source.id,
      instructions: { general: 'Label and prioritise new issues. Close genuine duplicates; leave uncertain duplicates open.' } },
  }
  await assert.rejects(runAgentTriggerCreateTool(context, { ...request, agentId: s.scoutId }), /only your own triggers/)
  await assert.rejects(runAgentTriggerCreateTool(context, { ...request, targetChannelId: s.elsewhereId }), /selected team/)
  await assert.rejects(runAgentTriggerCreateTool(
    await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId, interactive: false }), request), /own turn/)
  const grants = { project_operator: true, ...Object.fromEntries(BOARD_ISSUE_TRIAGE_TOOLS.map((id) => [id, true])) }
  await prisma.agent.update({ where: { id: s.ctoId }, data: { toolPolicy: { ...grants, ticket_update: false } } })
  await assert.rejects(runAgentTriggerCreateTool(context, request), /grant.*ticket_update/)
  await prisma.agent.update({ where: { id: s.ctoId }, data: { toolPolicy: grants } })
  const created = await runAgentTriggerCreateTool(context, request)
  assert.match(created.outputPreview, /Created/)
  const trigger = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: s.ctoId, eventName: 'board.issue_arrived' } })
  assert.equal(trigger.scopeKind, 'board_source')
  assert.equal(trigger.scopeRef, source.id)
  await assert.rejects(runAgentTriggerCreateTool(context, request), /already answered/)
  const otherTeamTrigger = await prisma.agentTrigger.create({ data: { agentId: s.ctoId, type: 'manual',
    name: 'Other team automation', targetChannelId: s.elsewhereId } })
  await assert.rejects(runAgentTriggerUpdateTool(context, {
    triggerId: otherTeamTrigger.id, targetChannelId: s.engId,
  }), /selected team/)
  const listed = await runAgentTriggerListTool(context, { agentId: s.ctoId })
  assert.match(listed.outputPreview, /Triage new Kelpie issues/)
  assert.doesNotMatch(listed.outputPreview, /Other team automation/)

  const arrive = async (providerCreatedAt: string) => {
    const task = await prisma.task.create({ data: {
      organizationId: s.organizationId, projectId: s.projectId, boardId: s.boardId, title: 'Nová chyba v Kelpie',
    } })
    await prisma.taskExternalLink.create({ data: {
      organizationId: s.organizationId, taskId: task.id, sourceId: source.id,
      externalId: randomUUID(), externalKey: '#42', externalUrl: 'https://github.com/example/kelpie/issues/42',
    } })
    await prisma.$transaction((tx) => recordInboundItemEvents(tx, {
      source, taskId: task.id, boardId: s.boardId, previous: null,
      next: { status: task.status, archivedAt: null, assigneeUserId: null, assigneeAgentId: null, detail: null },
      remoteStateId: 'open', providerCreatedAt,
    }))
    const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'created' } })
    assert.equal(await prisma.queueJob.count({ where: {
      topic: 'trigger.ticket.dispatch', payload: { path: ['taskEventId'], equals: event.id },
    } }), 1, 'the source fact has a durable dispatch')
    const job = { organizationId: parseOrganizationId(s.organizationId), taskEventId: event.id }
    await dispatchBoardIssueArrived(prisma, job)
    await dispatchBoardIssueArrived(prisma, job)
    return task.id
  }
  const backlog = await arrive(new Date(trigger.createdAt.getTime() - 1).toISOString())
  const fresh = await arrive(new Date(trigger.createdAt.getTime() + 1).toISOString())
  const deliveries = await prisma.agentTriggerDelivery.findMany({ where: { triggerId: trigger.id } })
  assert.equal(deliveries.length, 2, 'retries never add deliveries')
  const old = deliveries.find((row) => row.subjectKey === backlog)!
  assert.equal(InternalEventDeliveryPayloadSchema.parse(old.payload).skipReason, 'backlog')
  const current = deliveries.find((row) => row.subjectKey === fresh)!
  assert.equal(InternalEventDeliveryPayloadSchema.parse(current.payload).outcome, 'started')
  assert.equal(await prisma.run.count({ where: { agentId: s.ctoId, triggerId: trigger.id } }), 1)
  assert.equal(await prisma.agentTicketWork.count({ where: { agentId: s.ctoId } }), 0, 'no implementation work is created')
  assert.deepEqual(await deleteBoardSource(prisma, s.projectId, source.id), { ok: true })
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  assert.equal(stopped.enabled, false, 'removing the source stops the saved rule')
  assert.equal(await prisma.task.count({ where: { id: { in: [backlog, fresh] } } }), 2, 'source removal retains the tickets')
})
