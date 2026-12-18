import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, readArrivalWatch } from '@nessie/schemas'
import { ensurePersonalAssistantHome } from '@nessie/team-admin'
import { listConversationSources, moveConversationUpdates } from '@nessie/team-admin/agent-source-conversation'

import { endArrivalWatchIfDue } from '../../src/control/arrival-watch-expiry.js'
import { runStopWatchTool, runWatchForTool } from '../../src/run/watch-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

/**
 * Where an arrival watch answers (docs/standards/arrival-watches.md): one for
 * a single arrival in the chat it was asked in, like a one-off; a repeating
 * one in a conversation of its own, like a repeating schedule; and the line a
 * watch that ran out leaves goes where it reports by then.
 */
runDatabaseTest('a watch answers where it was asked, a repeating one in its own conversation, and ends where it reports', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `watch-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Watcher' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
    surfacePolicy: 'dm_only' } })
  const address = `${randomUUID()}@example.test`
  const account = await prisma.mailboxConnection.create({ data: { organizationId: organization.id, ownerUserId: user.id,
    createdByUserId: user.id, label: address, address, username: address, imapHost: 'imap.example.test',
    imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active' } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: account.id, agentId: agent.id,
    organizationId: organization.id, grantedByUserId: user.id } })
  const actorContext = await admitLocalActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { effectiveUserId: user.id, requestId: randomUUID() } }))
  const home = await ensurePersonalAssistantHome(prisma, { agentId: agent.id, organizationId: organization.id,
    teamId: team.id, userId: user.id })
  const chat = await prisma.thread.create({ data: { channelId: home.channelId, agentId: agent.id,
    startedByUserId: user.id, title: 'Samples' } })
  const announced: unknown[] = []
  const context = { prisma, agentId: agent.id, agentKind: 'personal_assistant', actorContext,
    run: { id: randomUUID(), interactive: true, threadId: chat.id },
    realtimeTransport: { publishWs: async (_scopes: unknown, message: { event: string; data: unknown }) => {
      announced.push([message.event, message.data])
      return message
    } },
    channel: { id: home.channelId, organizationId: organization.id, owningTeamId: team.id,
      systemChannelType: 'personal_assistant' } } as unknown as BuiltinToolRuntimeContext
  const watchFor = async (repeat: boolean) => {
    const { outputPreview } = await runWatchForTool(context, { source: 'email', from: ['@montage.example'],
      label: 'Montage replies', instructions: 'Summarise it.', repeat })
    const id = /watchId=([0-9a-f-]{36})/.exec(outputPreview)?.[1]
    assert.ok(id, outputPreview)
    return { receipt: outputPreview, row: await prisma.agentTrigger.findUniqueOrThrow({ where: { id } }) }
  }
  const viewer = { userId: user.id, organizationId: organization.id, teamId: team.id }
  const reporting = async (threadId: string) =>
    (await listConversationSources(prisma, { viewer, threadId }))?.map((source) => source.id)

  const once = await watchFor(false)
  assert.equal(readArrivalWatch(once.row.config)?.repeat, false, 'the row is a watch from its first write')
  assert.equal(once.row.targetThreadId, chat.id)
  assert.equal(once.row.reportThreadId, null)
  assert.match(once.receipt, /You will wake in this conversation/)

  const repeating = await watchFor(true)
  assert.equal(repeating.row.targetThreadId, chat.id)
  assert.ok(repeating.row.reportThreadId && repeating.row.reportThreadId !== chat.id)
  assert.match(repeating.receipt, new RegExp(`a conversation of its own \\(threadId=${repeating.row.reportThreadId}\\)`))
  assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: repeating.row.reportThreadId! } })).title,
    'Montage replies')
  assert.deepEqual(announced.map((entry) => (entry as [string, { threadId: string }])[1].threadId),
    [chat.id, repeating.row.reportThreadId], 'each is announced where it reports')
  assert.deepEqual(await reporting(chat.id), [once.row.id])
  assert.deepEqual(await reporting(repeating.row.reportThreadId!), [repeating.row.id])

  // The person moves the one they asked for once; it runs out there with nothing arrived.
  const moved = await prisma.$transaction((tx) => moveConversationUpdates(tx, { actor: viewer,
    from: { sourceIds: [once.row.id] }, to: 'new' }))
  assert.equal(moved.kind, 'moved', JSON.stringify(moved))
  const now = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: once.row.id } })
  assert.ok(now.reportThreadId && now.reportThreadId !== chat.id)
  const watch = readArrivalWatch(now.config)!
  const expired = new Date(new Date(watch.until).getTime() + 1_000)
  assert.equal(await endArrivalWatchIfDue(prisma, once.row.id, expired), true)
  const notices = await prisma.message.findMany({ where: { thread: { channelId: home.channelId },
    metadata: { path: ['arrivalWatch', 'triggerId'], equals: once.row.id } as Prisma.JsonNullableFilter } })
  assert.deepEqual(notices.map((notice) => notice.threadId), [now.reportThreadId], 'said once, where it reports now')
  assert.deepEqual(await reporting(now.reportThreadId!), [], 'an ended watch reports nowhere')

  // Stopping a watch ends it too, and the list hears of it.
  announced.length = 0
  await runStopWatchTool(context, { id: repeating.row.id })
  assert.equal(announced.length, 1)
  assert.deepEqual(await reporting(repeating.row.reportThreadId!), [])
})
