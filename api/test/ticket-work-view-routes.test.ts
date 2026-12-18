import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { deleteAgentTrigger, recordTaskEvent } from '@nessie/team-admin'
import type {
  BoardTicketWorkRecord,
  TaskTicketWorkRecord,
  TicketWorkThreadGate,
} from '@nessie/schemas'
import { read, withRoutes } from './fixtures/ticket-work-routes.js'

// What the project sees of a ticket's work, through the real routes against
// Postgres (docs/standards/ticket-work.md → "What the project sees"): the
// chip's records and the skip worth saying, the thread linked only for a
// reader who may open it, the board's badges and dots, and the work thread's
// posting rule. Every read is the ticket's, board's or thread's own, never the
// owner-only Triggers routes'.

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the chip names the work, its last wake and its limit, and links the thread for its readers', async () => {
  await withRoutes(async ({ app, as, s }) => {
    const { status, data } = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
    assert.equal(status, 200)
    assert.equal(data.records.length, 1)
    const [record] = data.records
    assert.equal(record!.id, s.workingRecord.id)
    assert.equal(record!.status, 'active')
    assert.equal(record!.agent.name, 'CTO')
    assert.equal(record!.startedByName, 'Ondrej')
    assert.equal(record!.lastWakeReason, 'ticket_commented')
    assert.equal(record!.wakeCount, 3)
    assert.equal(record!.wakeLimit, null, 'historical wake limits no longer constrain the workflow')
    assert.deepEqual(record!.thread, { id: s.workingRecord.threadId, channelId: s.room.id })
    assert.equal(data.lastSkip, null)

    // A thread in a room the reader is not in: the chip, and no door.
    as(s.member.id)
    const closed = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.closed.id}/work`)
    assert.equal(closed.data.records[0]!.status, 'parked')
    assert.equal(closed.data.records[0]!.thread, null)
    as(s.editor.id)
    const opened = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.closed.id}/work`)
    assert.equal(opened.data.records[0]!.thread?.id, s.closedRecord.threadId)

    // Someone who cannot read the ticket is told nothing about it.
    as(s.outsider.id)
    assert.equal((await read(app, `/api/v1/tasks/${s.working.id}/work`)).status, 404)
  })
})

dbTest('a move that started nothing is said on the ticket until work starts after it', async () => {
  await withRoutes(async ({ app, s, prisma }) => {
    const skip = (taskId: string, skipReason: string, createdAt: Date) => prisma.agentTriggerDelivery.create({
      data: {
        createdAt,
        dedupeKey: `ticket:${s.trigger.id}:${randomUUID()}`,
        errorMessage: skipReason,
        payload: {
          eventType: 'column_entered', originKind: 'agent', outcome: 'skipped', skipReason,
          taskEventId: randomUUID(), taskId,
        },
        source: 'pickup',
        status: 'skipped',
        triggerId: s.trigger.id,
      },
    })
    const fresh = await prisma.task.create({
      data: { organizationId: s.organization.id, projectId: s.project.id, title: 'Moved by an agent' },
    })
    await skip(fresh.id, 'agent_origin', new Date())
    const said = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${fresh.id}/work`)
    assert.deepEqual(said.data.records, [])
    assert.equal(said.data.lastSkip?.reason, 'agent_origin')
    assert.equal(said.data.lastSkip?.agentName, 'CTO')
    assert.equal(said.data.lastSkip?.assignmentAgentId, undefined)
    const assignmentRule = { boardId: s.board.id, onAssignment: true, instructions: { general: 'Triage it.' } }
    await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { config: assignmentRule } })
    const readSuggestion = async () => (await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${fresh.id}/work`))
      .data.lastSkip?.assignmentAgentId
    assert.equal(await readSuggestion(), s.trigger.agentId)
    await prisma.task.update({ where: { id: fresh.id }, data: { status: 'done' } })
    assert.equal(await readSuggestion(), undefined, 'the ticket has since moved into the default ending category')
    await prisma.task.update({ where: { id: fresh.id }, data: { status: 'in_progress' } })
    assert.equal(await readSuggestion(), s.trigger.agentId)
    await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: {
      config: { ...assignmentRule, endOn: [{ id: s.doing.id }] },
    } })
    assert.equal(await readSuggestion(), undefined, 'the rule ends work in this particular column')
    await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: {
      config: { ...assignmentRule, typeIds: [randomUUID()] },
    } })
    assert.equal(await readSuggestion(), undefined)

    // Older than the work that did start: nothing to say any more.
    await skip(s.working.id, 'token_origin', new Date(Date.now() - 60 * 60 * 1000))
    assert.equal((await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)).data.lastSkip, null)

    // Bookkeeping skips are the Triggers page's, not the ticket's.
    const other = await prisma.task.create({
      data: { organizationId: s.organization.id, projectId: s.project.id, title: 'Between start columns' },
    })
    await skip(other.id, 'already_in_pickup_column', new Date())
    assert.equal((await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${other.id}/work`)).data.lastSkip, null)

    // A pickup that failed and switched its trigger off is said on the ticket.
    const failed = await prisma.task.create({
      data: { organizationId: s.organization.id, projectId: s.project.id, title: 'Picked up as the channel went' },
    })
    await prisma.agentTriggerDelivery.create({
      data: {
        dedupeKey: `ticket:${s.trigger.id}:${randomUUID()}`,
        errorMessage: 'its agent is no longer in the target channel',
        payload: {
          eventType: 'column_entered', originKind: 'session', outcome: 'pickup', wakeReason: 'pickup',
          taskEventId: randomUUID(), taskId: failed.id,
        },
        source: 'pickup',
        status: 'failed',
        triggerId: s.trigger.id,
      },
    })
    const readFailed = () => read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${failed.id}/work`)
    assert.equal((await readFailed()).data.lastSkip, null, 'a failure still being retried is not the ticket\'s news yet')
    await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { status: 'error', enabled: false } })
    assert.equal((await readFailed()).data.lastSkip?.reason, 'trigger_failed')
  })
})

dbTest('an assignment retains its named rule after removal even before work starts', async () => {
  await withRoutes(async ({ app, prisma, s }) => {
    const config = { boardId: s.board.id, onAssignment: true, pickup: { columnIds: [s.done.id] } }
    await prisma.agentTrigger.update({ where: { id: s.paused.id }, data: { name: 'Original rule', config } })
    const createAssigned = () => prisma.$transaction(async (tx) => {
      const task = await tx.task.create({ data: { organizationId: s.organization.id, projectId: s.project.id,
        assigneeAgentId: s.reviewer.id, title: 'Assigned ticket' } })
      const event = await recordTaskEvent(tx, { taskId: task.id, eventType: 'assigned',
        payload: { origin: { kind: 'session' }, by: s.editor.id, assigneeAgentId: s.reviewer.id } })
      await tx.queueJob.deleteMany({ where: { idempotencyKey: `trigger.ticket.dispatch:${event.id}` } })
      return task.id
    })
    const assigned = await createAssigned()
    const workUrl = (id: string) => `/api/v1/tasks/${id}/work`
    const boardUrl = `/api/v1/tasks/projects/${s.project.id}/boards/${s.board.id}/ticket-work`
    const readBoard = async () => (await read<BoardTicketWorkRecord>(app, boardUrl)).data
    const result = await read<TaskTicketWorkRecord>(app, workUrl(assigned))
    assert.equal(result.data.inactiveAssignmentTriggers?.[0]?.id, s.paused.id)
    assert.deepEqual((await readBoard()).inactiveAssignments, [
      { taskId: assigned, rules: [{ id: s.paused.id, name: 'Original rule', removed: false }] },
    ])
    for (const status of ['error', 'needs_reauthorization'] as const) {
      await prisma.agentTrigger.update({ where: { id: s.paused.id }, data: { status } })
      const rule = { id: s.paused.id, name: 'Original rule', removed: false, status }
      const work = await read<TaskTicketWorkRecord>(app, workUrl(assigned))
      assert.deepEqual(work.data.inactiveAssignmentTriggers, [rule])
      const board = await readBoard()
      assert.deepEqual(board.inactiveAssignments, [{ taskId: assigned, rules: [rule] }])
      assert.equal(board.pickups.find((pickup) => pickup.triggerId === s.paused.id)?.status, status)
    }
    assert.equal(await deleteAgentTrigger(prisma, { organizationId: s.organization.id, triggerId: s.paused.id }), true)
    const noRule = await createAssigned()
    await prisma.agentTrigger.create({ data: { agentId: s.reviewer.id, type: 'ticket_changed',
      scopeBoardId: s.board.id, scopeProjectId: s.project.id, targetChannelId: s.room.id, name: 'Replacement rule', config } })

    const original = (await read<TaskTicketWorkRecord>(app, workUrl(assigned))).data
    assert.deepEqual(original.inactiveAssignmentTriggers, [{ id: s.paused.id, name: 'Original rule', removed: true }])
    assert.equal(original.startableAssignmentTriggers, undefined)
    const none = (await read<TaskTicketWorkRecord>(app, workUrl(noRule))).data
    assert.equal(none.noAssignmentTrigger, true)
    assert.equal(none.startableAssignmentTriggers, undefined)
    const board = await readBoard()
    assert.deepEqual(board.inactiveAssignments, [
      { taskId: assigned, rules: [{ id: s.paused.id, name: 'Original rule', removed: true }] },
    ])
    assert.ok(board.pickups.some((rule) => rule.triggerId === s.paused.id && rule.removed && rule.triggerName === 'Original rule'))
    const persisted = await prisma.task.findUniqueOrThrow({ where: { id: assigned } })
    assert.equal(persisted.assigneeAgentId, s.reviewer.id)
    assert.deepEqual(persisted.assignmentTriggerIds, [s.paused.id])
  })
})

dbTest('the board uses assignment history only for tickets without stored rule bindings', async () => {
  await withRoutes(async ({ app, prisma, s }) => {
    const day = (value: number) => new Date(Date.UTC(2026, 0, value))
    await prisma.agentTrigger.update({ where: { id: s.paused.id }, data: {
      createdAt: day(3), config: { boardId: s.board.id, onAssignment: true },
    } })
    const create = (createdAt: Date, binding?: string[]) => prisma.task.create({ data: {
      organizationId: s.organization.id, projectId: s.project.id, title: 'Assigned ticket',
      assigneeAgentId: s.reviewer.id, createdAt,
      ...(binding === undefined ? {} : { assignmentTriggerIds: binding }),
    } })
    const [bound, empty, legacy, tooEarly, fallback] = await Promise.all([
      create(day(1), [s.paused.id]), create(day(5), []), create(day(1)),
      create(day(1)), create(day(5)),
    ])
    await prisma.taskEvent.createMany({ data: [
      { taskId: legacy.id, eventType: 'assigned', createdAt: day(2) },
      { taskId: legacy.id, eventType: 'unassigned', createdAt: day(4) },
      { taskId: tooEarly.id, eventType: 'assigned', createdAt: day(2) },
      { taskId: tooEarly.id, eventType: 'commented', createdAt: day(5) },
    ] })
    const board = await read<BoardTicketWorkRecord>(app, `/api/v1/tasks/projects/${s.project.id}/boards/${s.board.id}/ticket-work`)
    assert.equal(board.status, 200)
    assert.deepEqual(board.data.inactiveAssignments?.map(mark => mark.taskId).sort(),
      [bound.id, legacy.id, fallback.id].sort())
    assert.ok(board.data.inactiveAssignments?.every(mark => mark.rules[0]?.id === s.paused.id))
    assert.ok(!board.data.inactiveAssignments?.some(mark => mark.taskId === empty.id))
  })
})

dbTest('the board says which columns start work, which cards work is on, and who may add a doorway', async () => {
  await withRoutes(async ({ app, as, s }) => {
    const { status, data } = await read<BoardTicketWorkRecord>(
      app, `/api/v1/tasks/projects/${s.project.id}/boards/${s.board.id}/ticket-work`,
    )
    assert.equal(status, 200)
    assert.deepEqual(data.pickups, [
      { agentId: s.cto.id, agentName: 'CTO', columnId: s.doing.id, triggerId: s.trigger.id, triggerName: 'Pick up' },
      { agentId: s.reviewer.id, agentName: 'Reviewer', columnId: s.done.id, triggerId: s.paused.id, inactive: true },
    ])
    assert.deepEqual(
      data.cards.map((card) => [card.taskId, card.status, card.stateReason]).sort(),
      [
        [s.working.id, 'active', null],
        [s.stopped.id, 'failed', 'limit_wakes'],
        [s.closed.id, 'parked', null],
      ].sort(),
      'live work and work a limit stopped; finished work leaves no dot',
    )
    assert.equal(data.viewerCanCreateTriggers, false)
    as(s.editor.id, ['owner'])
    assert.equal((await read<BoardTicketWorkRecord>(
      app, `/api/v1/tasks/projects/${s.project.id}/boards/${s.board.id}/ticket-work`,
    )).data.viewerCanCreateTriggers, true, 'the Triggers routes\' own owner gate')
    as(s.outsider.id)
    assert.equal((await read(app, `/api/v1/tasks/projects/${s.project.id}/boards/${s.board.id}/ticket-work`)).status, 404)
  })
})

dbTest('a work thread says who may write in it; an ordinary thread is none', async () => {
  await withRoutes(async ({ app, as, s }) => {
    const url = `/api/v1/tasks/threads/${s.workingRecord.threadId}/ticket-work`
    assert.equal((await read(app, url + '?channelId=' + s.room.id)).status, 200)
    assert.equal((await read(app, url + '?channelId=' + randomUUID())).status, 404)
    assert.equal((await read(app, url + '?channelId=bad')).status, 400)
    const editor = await read<TicketWorkThreadGate>(app, url)
    assert.equal(editor.status, 200)
    assert.equal(editor.data.taskId, s.working.id)
    assert.equal(editor.data.taskTitle, 'Fix login redirect')
    assert.equal(editor.data.viewerCanPost, true)

    // Reads the public room, cannot edit the board: sees it, may not steer it.
    as(s.outsider.id)
    const outsider = await read<TicketWorkThreadGate>(app, url)
    assert.equal(outsider.status, 200)
    assert.equal(outsider.data.viewerCanPost, false)
    // A room they are not in is not theirs to ask about.
    assert.equal((await read(app, `/api/v1/tasks/threads/${s.closedRecord.threadId}/ticket-work`)).status, 404)

    as(s.editor.id)
    const ordinary = await read<TicketWorkThreadGate | null>(app, `/api/v1/tasks/threads/${s.ordinaryThread.id}/ticket-work`)
    assert.equal(ordinary.status, 200)
    assert.equal(ordinary.data, null)
    const wrongRoom = `/api/v1/tasks/threads/${s.ordinaryThread.id}/ticket-work?channelId=${randomUUID()}`
    assert.equal((await read(app, wrongRoom)).status, 404)

    // The editor can read both Engineering and Leads. That does not make a
    // Leads conversation a valid destination under the Engineering room.
    const leads = `/api/v1/tasks/threads/${s.closedRecord.threadId}/ticket-work`
    assert.equal((await read(app, leads)).status, 200)
    assert.equal((await read(app, leads + '?channelId=' + s.room.id)).status, 404)
  })
})

dbTest('a work thread says whether a message there reaches the agent, and why not', async () => {
  await withRoutes(async ({ app, s, prisma }) => {
    const outcome = async (threadId: string) =>
      (await read<TicketWorkThreadGate>(app, `/api/v1/tasks/threads/${threadId}/ticket-work`)).data.messageOutcome
    assert.equal(await outcome(s.workingRecord.threadId), 'wakes')
    const finished = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: s.finished.id } })
    assert.equal(await outcome(finished.threadId), 'work_ended')
    await prisma.agentTrigger.update({
      where: { id: s.trigger.id },
      data: { config: { ...(s.trigger.config as Record<string, unknown>), follow: { kinds: ['comment'] } } },
    })
    assert.equal(await outcome(s.workingRecord.threadId), 'not_followed')
    await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { enabled: false, status: 'paused' } })
    assert.equal(await outcome(s.workingRecord.threadId), 'trigger_disabled')
  })
})

dbTest('the chip lists the ticket\'s work history, and a refused re-entry says the work did not resume', async () => {
  await withRoutes(async ({ app, s, prisma }) => {
    const row = (eventType: string, payload: Record<string, unknown>, createdAt: Date) => prisma.taskEvent.create({
      data: {
        taskId: s.working.id, eventType, createdAt,
        payload: {
          origin: { kind: 'system' }, workId: s.workingRecord.id, triggerId: s.trigger.id, agentId: s.cto.id, ...payload,
        },
      },
    })
    const base = Date.now() - 10_000
    await row('work_started', { status: 'active', reason: null, by: s.editor.id }, new Date(base))
    await row('work_paused', { status: 'parked', reason: null, by: `agent:${s.cto.id}` }, new Date(base + 1000))
    const { data } = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
    assert.deepEqual(
      data.history.map((entry) => [entry.eventType, entry.agentName, entry.byName]),
      [['work_paused', 'CTO', 'CTO'], ['work_started', 'CTO', 'Ondrej']],
      'newest first, who caused each by name',
    )

    // An agent's move back into the start-work column left the work parked.
    const parked = await prisma.task.create({
      data: { organizationId: s.organization.id, projectId: s.project.id, title: 'Parked' },
    })
    const record = await prisma.agentTicketWork.create({ data: {
      agentId: s.cto.id, organizationId: s.organization.id, projectId: s.project.id, taskId: parked.id,
      triggerId: s.trigger.id, threadId: s.workingRecord.threadId, startedByUserId: s.editor.id, status: 'parked',
      startedAt: new Date(base),
    } })
    const followSkip = (reentry: boolean) => prisma.agentTriggerDelivery.create({
      data: {
        dedupeKey: `ticket:${s.trigger.id}:${randomUUID()}`,
        errorMessage: 'agent_origin',
        payload: {
          eventType: 'column_entered', originKind: 'agent', outcome: 'skipped', skipReason: 'agent_origin',
          taskEventId: randomUUID(), taskId: parked.id, ...(reentry ? { reentry: true } : {}),
        },
        source: 'follow',
        status: 'skipped',
        triggerId: s.trigger.id,
      },
    })
    // An agent's ordinary move of live work is the Triggers page's business…
    await followSkip(false)
    assert.equal((await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${parked.id}/work`)).data.lastSkip, null)
    // …a refused re-entry is the ticket's.
    await followSkip(true)
    const said = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${parked.id}/work`)
    assert.deepEqual([said.data.lastSkip?.reason, said.data.lastSkip?.reentry], ['agent_origin', true])
    assert.equal(said.data.records[0]?.id, record.id)
  })
})

dbTest('the chip names the pending reminder and the open question, and only a board editor may cancel the reminder', async () => {
  await withRoutes(async ({ app, as, s, prisma }) => {
    const dueAt = new Date(Date.now() + 15 * 60 * 1000)
    const reminder = await prisma.agentReminder.create({
      data: {
        agentId: s.cto.id, threadId: s.workingRecord.threadId, workId: s.workingRecord.id,
        dueAt, note: 'waiting for CI',
      },
    })
    const askedAt = new Date(Date.now() - 5 * 60 * 1000)
    await prisma.agentTicketWork.update({ where: { id: s.workingRecord.id }, data: { awaitingAnswerAt: askedAt } })
    // A member of the organisation outside the project: reads the ticket
    // here (the harness lets every viewer but the outsider read it), cannot
    // edit its board.
    const reader = await prisma.user.create({
      data: { displayName: 'Reader', email: `work-view-reader-${randomUUID()}@example.test` },
    })
    await prisma.organizationMember.create({
      data: { organizationId: s.organization.id, userId: reader.id, role: 'member' },
    })
    const cancel = (reminderId: string) =>
      app.inject({ method: 'DELETE', url: `/api/v1/tasks/${s.working.id}/work/reminders/${reminderId}` })
    try {
      const seen = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
      assert.equal(seen.data.viewerCanEditBoard, true)
      assert.deepEqual(seen.data.records[0]!.pendingReminder, {
        id: reminder.id, dueAt: dueAt.toISOString(), note: 'waiting for CI',
      })
      assert.equal(seen.data.records[0]!.awaitingAnswerAt, askedAt.toISOString())

      as(reader.id)
      const read_ = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
      assert.equal(read_.status, 200)
      assert.equal(read_.data.viewerCanEditBoard, false, 'no Cancel for a reader who cannot edit the board')
      assert.equal(read_.data.records[0]!.pendingReminder?.note, 'waiting for CI', 'but the reminder is said')
      const refused = await cancel(reminder.id)
      assert.equal(refused.statusCode, 403)
      assert.equal((refused.json() as { error: { code: string } }).error.code, 'TICKET_WORK_REMINDER_READ_ONLY')
      as(s.outsider.id)
      assert.equal((await cancel(reminder.id)).statusCode, 404, 'someone who cannot read the ticket learns nothing')
      assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, 'pending')

      as(s.editor.id)
      const cancelled = await cancel(reminder.id)
      assert.equal(cancelled.statusCode, 200)
      const row = await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })
      assert.deepEqual([row.status, row.cancelledReason], ['cancelled', 'person'])
      // The work thread says who cancelled it, and the audit trail records it.
      const trace = await prisma.message.findFirstOrThrow({
        where: {
          threadId: s.workingRecord.threadId,
          role: 'system',
          metadata: { path: ['ticketWorkEvent', 'kind'], equals: 'reminder_cancelled' },
        },
      })
      assert.equal(trace.content, 'Reminder cancelled: Ondrej cancelled the agent\'s reminder')
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { organizationId: s.organization.id, action: 'trigger.reminder_cancelled', resourceId: reminder.id },
      })
      assert.equal(audit.actorId, s.editor.id)
      assert.equal(audit.resourceType, 'agent_reminder')
      const again = await cancel(reminder.id)
      assert.equal(again.statusCode, 404)
      assert.equal((again.json() as { error: { code: string } }).error.code, 'REMINDER_NOT_FOUND')
      const after = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
      assert.equal(after.data.records[0]!.pendingReminder, null)

      // A reminder on another ticket's work is not this ticket's to cancel.
      const elsewhere = await prisma.agentReminder.create({
        data: { agentId: s.cto.id, threadId: s.closedRecord.threadId, workId: s.closedRecord.id, dueAt, note: 'later' },
      })
      assert.equal((await cancel(elsewhere.id)).statusCode, 404)
      assert.equal((await cancel('not-a-uuid')).statusCode, 404)
    } finally {
      await prisma.user.delete({ where: { id: reader.id } })
    }
  })
})

dbTest('members and org admins see delegation without private work or actor metadata', async () => {
  await withRoutes(async ({ app, as, s, prisma }) => {
    await prisma.agent.update({ where: { id: s.cto.id }, data: {
      visibility: 'private', ownerUserId: s.editor.id, name: 'PRIVATE-CTO-SENTINEL',
    } })
    const privateRule = await prisma.agentTrigger.create({ data: {
      agentId: s.cto.id, type: 'ticket_changed', scopeBoardId: s.board.id, scopeProjectId: s.project.id,
      targetChannelId: s.room.id, config: { boardId: s.board.id, onAssignment: true },
      name: 'PRIVATE-ASSIGNMENT-SENTINEL', enabled: false, status: 'paused',
    } })
    await prisma.task.update({ where: { id: s.working.id }, data: {
      assigneeAgentId: s.cto.id, assignmentTriggerIds: [privateRule.id],
    } })
    const boardUrl = `/api/v1/tasks/projects/${s.project.id}/boards/${s.board.id}/ticket-work`
    await prisma.taskEvent.create({ data: { taskId: s.working.id, eventType: 'work_started', payload: {
      workId: s.workingRecord.id, agentId: s.cto.id, triggerId: s.trigger.id,
      status: 'active', reason: null, origin: { kind: 'system' }, by: `agent:${s.cto.id}`,
    } } })
    for (const roles of [['member'], ['admin'], ['owner']]) {
      as(s.member.id, roles)
      const response = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
      assert.equal(response.status, 200)
      assert.deepEqual(response.data.records, [])
      assert.deepEqual(response.data.delegated, [{ owner: { userId: s.editor.id, name: 'Ondrej' }, status: 'active' }])
      assert.deepEqual(response.data.history[0]?.delegatedOwner, { userId: s.editor.id, name: 'Ondrej' })
      assert.deepEqual(response.data.history[0]?.byDelegatedOwner, { userId: s.editor.id, name: 'Ondrej' })
      const board = await read<BoardTicketWorkRecord>(app, boardUrl)
      assert.equal(board.status, 200)
      assert.deepEqual(board.data.pickups, [
        { agentId: s.reviewer.id, agentName: 'Reviewer', columnId: s.done.id, triggerId: s.paused.id, inactive: true },
      ])
      assert.equal(board.data.inactiveAssignments, undefined)
      assert.deepEqual(board.data.cards, [])
      assert.equal(board.data.delegatedCards?.[0]?.owner.userId, s.editor.id)
      const json = JSON.stringify([response.data, board.data])
      for (const privateValue of [s.cto.id, s.trigger.id, s.workingRecord.id, s.workingRecord.threadId,
        privateRule.id, 'PRIVATE-ASSIGNMENT-SENTINEL', 'PRIVATE-CTO-SENTINEL', 'Triage it.']) {
        assert.ok(!json.includes(privateValue), privateValue)
      }
    }
    as(s.editor.id)
    const owner = await read<TaskTicketWorkRecord>(app, `/api/v1/tasks/${s.working.id}/work`)
    assert.equal(owner.data.records[0]?.agent.id, s.cto.id)
    assert.equal(owner.data.records[0]?.id, s.workingRecord.id)
    assert.deepEqual(owner.data.delegated, [])
    assert.equal(owner.data.history[0]?.agentName, 'PRIVATE-CTO-SENTINEL')
    assert.deepEqual((await read<BoardTicketWorkRecord>(app, boardUrl)).data.inactiveAssignments, [{
      taskId: s.working.id,
      rules: [{ id: privateRule.id, name: 'PRIVATE-ASSIGNMENT-SENTINEL', removed: false }],
    }])
  })
})
