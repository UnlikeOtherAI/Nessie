import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { runLiveProgressStartTool, runLiveProgressStopTool } from '../../src/run/live-progress-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

/**
 * What `live_progress_start` and `live_progress_stop` refuse. They reach a
 * person's phone, so they act for the one person asking and for work that
 * person may read; docs/standards/live-progress.md.
 */
const setup = async (t: { after(fn: () => Promise<void>): void }) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `live-tools-${randomUUID()}` } })
  const organizationId = organization.id
  const asker = await prisma.user.create({ data: { displayName: 'Asker' } })
  const other = await prisma.user.create({ data: { displayName: 'Somebody else' } })
  await prisma.organizationMember.createMany({ data: [asker, other].map(({ id }) => (
    { organizationId, userId: id, role: 'member' as const })) })
  const project = await prisma.project.create({ data: { name: 'Launch', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Launch', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: asker.id } })
  await prisma.teamMember.createMany({ data: [asker, other].map(({ id }) => ({ teamId: team.id, userId: id })) })
  const [agent, colleague] = await Promise.all(['CTO', 'Researcher'].map((name) => (
    prisma.agent.create({ data: { name, organizationId, teamId: team.id, todosEnabled: true } }))))
  const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id, teamId: team.id,
    label: 'Room', slug: randomUUID(), members: { create: { userId: asker.id } } } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Launch' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [asker.id, other.id] } } })
    await prisma.$disconnect()
  })

  const phone = (userId = asker.id) => prisma.deviceToken.create({ data: { organizationId, userId,
    platform: 'android', token: randomUUID(), liveProgress: true } })
  // One made for a person belongs to their own conversation with the agent, never to this room.
  const checklist = (data: { agentId?: string; principalUserId?: string; status?: 'completed' } = {}) => (
    prisma.agentTodo.create({ data: { organizationId, teamId: team.id, agentId: agent.id, title: 'Launch',
      status: 'running', threadId: data.principalUserId ? null : thread.id, ...data }, select: { id: true } }))
  const ticket = (projectId = project.id, status: 'inbox' | 'done' = 'inbox') => prisma.task.create({ data: {
    organizationId, projectId, title: 'Move the invoices', status }, select: { id: true } })
  const turn = (who: { interactive?: boolean; actorType?: 'user' | 'agent'; userId?: string } = {}) => {
    const { interactive = true, actorType = 'user', userId = asker.id } = who
    return {
      actorContext: AuthorizedActionContextSchema.parse({
        actor: { actorType, actorId: actorType === 'user' ? userId : agent.id, roles: ['member'] },
        tenant: { organizationId, teamId: team.id },
        actionContext: { requestId: randomUUID() },
      }),
      agentId: agent.id, agentKind: 'shared', channel: { ...channel, owningTeamId: team.id }, prisma,
      run: { id: randomUUID(), threadId: thread.id, interactive },
    } as unknown as BuiltinToolRuntimeContext
  }
  const active = () => prisma.liveProgress.findMany({ where: { organizationId, endedAt: null },
    select: { userId: true, agentId: true, threadId: true, todoId: true } })
  return { prisma, organizationId, asker, other, agent, colleague, team, thread,
    phone, checklist, ticket, turn, active }
}

runDatabaseTest('it goes to the phone of the person asking, for the agent and the conversation asked', async (t) => {
  const { asker, other, agent, thread, phone, checklist, turn, active } = await setup(t)
  await Promise.all([phone(), phone(other.id)])
  const { id: todoId } = await checklist()
  const result = await runLiveProgressStartTool(turn(), { todoId })
  assert.match(result.outputPreview, /on their phone now.*phones=1/)
  assert.deepEqual(await active(), [{ userId: asker.id, agentId: agent.id, threadId: thread.id, todoId }])
  assert.match((await runLiveProgressStartTool(turn(), { todoId })).outputPreview, /on their phone already/)

  assert.match((await runLiveProgressStopTool(turn({ userId: other.id }), {})).outputPreview, /Nothing of yours/)
  assert.equal((await active()).length, 1, 'somebody else cannot take it off')
  assert.match((await runLiveProgressStopTool(turn(), {})).outputPreview, /Taken off their phone \(1\)/)
  assert.deepEqual(await active(), [])
})

runDatabaseTest('nobody asking means nothing on anybody\'s phone', async (t) => {
  const { phone, checklist, turn, active } = await setup(t)
  await phone()
  const { id: todoId } = await checklist()
  for (const context of [turn({ interactive: false }), turn({ actorType: 'agent' })]) {
    await assert.rejects(runLiveProgressStartTool(context, { todoId }), /nobody is behind this turn/)
    await assert.rejects(runLiveProgressStopTool(context, {}), /nobody is behind this turn/)
  }
  assert.deepEqual(await active(), [])
})

runDatabaseTest('only the agent\'s own open checklist, made for everybody or for the person asking', async (t) => {
  const { asker, other, colleague, phone, checklist, turn, active } = await setup(t)
  await phone()
  const refused = await Promise.all([checklist({ agentId: colleague.id }), checklist({ principalUserId: other.id })])
  for (const { id: todoId } of refused) {
    await assert.rejects(runLiveProgressStartTool(turn(), { todoId }), /No checklist of yours/)
  }
  const { id: over } = await checklist({ status: 'completed' })
  await assert.rejects(runLiveProgressStartTool(turn(), { todoId: over }), /That checklist is over/)
  assert.deepEqual(await active(), [])
  const { id: theirs } = await checklist({ principalUserId: asker.id })
  await runLiveProgressStartTool(turn(), { todoId: theirs })
  assert.equal((await active()).length, 1)
})

runDatabaseTest('a ticket the person cannot open is named, and nothing starts', async (t) => {
  const { prisma, organizationId, team, phone, ticket, turn, active } = await setup(t)
  await phone()
  const hidden = await prisma.project.create({ data: { name: 'Hidden', organizationId, teamId: team.id,
    visibility: 'protected' } })
  const [open, secret, done] = [await ticket(), await ticket(hidden.id), await ticket(undefined, 'done')]
  await assert.rejects(runLiveProgressStartTool(turn(), { ticketIds: [open.id, secret.id] }),
    (error: Error) => error.message.includes(secret.id) && !error.message.includes(open.id))
  await assert.rejects(runLiveProgressStartTool(turn(), { ticketIds: [done.id] }), /Those tickets are finished/)
  await assert.rejects(runLiveProgressStartTool(turn(), { ticketIds: [open.id], todoId: randomUUID() }), /not both/)
  assert.deepEqual(await active(), [])
  await runLiveProgressStartTool(turn(), { ticketIds: [open.id, done.id] })
  assert.equal((await active()).length, 1)
})

runDatabaseTest('without a phone that can show it, or with it switched off, the agent is told why', async (t) => {
  const { prisma, asker, phone, checklist, turn, active } = await setup(t)
  const { id: todoId } = await checklist()
  assert.match((await runLiveProgressStartTool(turn(), { todoId })).outputPreview, /no phone of theirs can show it/)
  await phone()
  await prisma.user.update({ where: { id: asker.id }, data: { preferences: { pushLiveProgress: false } } })
  assert.match((await runLiveProgressStartTool(turn(), { todoId })).outputPreview, /switched live progress/)
  assert.deepEqual(await active(), [])
})
