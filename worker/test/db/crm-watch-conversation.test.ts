import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { resolveAgentConversation } from '@nessie/team-admin'
import { ordinaryConversationRefusal } from '@nessie/team-admin/agent-source-conversation'

import { reportConversationInDm } from '../../src/control/agent-dm-report-conversation.js'
import { runDatabaseTest } from './support.js'
import { newTask, seedTicketWork } from './ticket-work-fixture.js'

// Watched CRM records report into one conversation of the person's DM with the
// agent (docs/plans/2026-12-17-agent-conversation-organisation.md → D5), and a
// CRM watch run is admitted in that conversation or in General
// (`crm-watch-run-admission.ts`), never in another agentless thread or a
// workspace.

runDatabaseTest('CRM watches report into their own conversation of the DM, follow a move, and stay in a room that is no DM', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const report = (home: { channelId: string; threadId: string }) => prisma.$transaction((tx) =>
    reportConversationInDm(tx, { home, agentId: s.agentId, userId: s.editorId, source: { kind: 'crm_watches' } }))

  const general = await prisma.$transaction((tx) => resolveAgentConversation(tx, { agentId: s.agentId,
    organizationId: s.organizationId, onBehalfOfUserId: s.editorId, teamId: s.teamId }))
  assert.ok(general)
  const first = await report(general)
  assert.equal(first.channelId, general.channelId)
  assert.notEqual(first.threadId, general.threadId, 'not General')
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { channelId: general.channelId,
    agentId: s.agentId, kind: 'crm_watches' } })
  assert.equal(binding.threadId, first.threadId)
  assert.deepEqual(await report(general), first, 'every watch shares the one conversation')

  // What a CRM watch run is admitted in.
  const room = { agentId: s.agentId, channelId: general.channelId }
  assert.equal(await ordinaryConversationRefusal(prisma, room, first.threadId), null)
  assert.equal(await ordinaryConversationRefusal(prisma, room, general.threadId), 'general')
  const agentless = await prisma.thread.create({ data: { channelId: general.channelId } })
  assert.equal(await ordinaryConversationRefusal(prisma, room, agentless.id), 'other_agent',
    'an agentless thread that is not the room\'s General')
  const workspace = await prisma.thread.create({ data: { channelId: general.channelId, agentId: s.agentId } })
  await prisma.agentTicketWork.create({ data: { organizationId: s.organizationId, triggerId: null, agentId: s.agentId,
    taskId: (await newTask(prisma, s, { title: 'A ticket' })).id, projectId: s.projectId,
    threadId: workspace.id, status: 'active', startedByUserId: s.editorId } })
  assert.equal(await ordinaryConversationRefusal(prisma, room, workspace.id), 'workspace')

  // The person moves the watches' updates: the next report goes where the binding names now.
  const moved = await prisma.thread.create({ data: { channelId: general.channelId, agentId: s.agentId,
    startedByUserId: s.editorId } })
  await prisma.agentConversationBinding.update({ where: { id: binding.id }, data: { threadId: moved.id } })
  assert.deepEqual(await report(general), { channelId: general.channelId, threadId: moved.id })

  // A room that is not this person's DM with the agent keeps the place the caller had.
  const projectRoom = { channelId: s.channelId, threadId: (await prisma.thread.create({ data: { channelId: s.channelId } })).id }
  assert.deepEqual(await report(projectRoom), projectRoom)
})
