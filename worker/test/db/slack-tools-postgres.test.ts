import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import {
  runSlackConversationsListTool,
  runSlackMessagesSearchTool,
  runSlackThreadReadTool,
} from '../../src/run/pa-tools/slack-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/**
 * The Slack reads against Postgres: the person's own imported messages in the
 * run's team, each at its latest version, a deleted one never, and the owner's
 * scope in the sink before anything is returned. The rows are what the Slack
 * sync writes (`worker/src/control/comms-persistence.ts`); no Slack was called.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Slack reads return the latest imported version of the person\'s own messages', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `slack-tools-${randomUUID()}` } })
  const users = await Promise.all(['Jana', 'Petr'].map((displayName) =>
    prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName } })))
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  const [jana, petr] = users as [typeof users[0], typeof users[0]]
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Launch' } })
  const [team, otherTeam] = await Promise.all(['Launch', 'Elsewhere'].map((name) =>
    prisma.team.create({ data: { projectId: project.id, name } })))
  const connection = (ownerUserId: string, teamId: string, tenant: string) => prisma.commsConnection.create({ data: {
    organizationId: org.id, teamId, ownerUserId, provider: 'slack', externalTenantId: tenant,
    externalUserId: `U-${ownerUserId.slice(0, 6)}`,
  } })
  const mine = await connection(jana.id, team!.id, 'T-ACME')
  const mineElsewhere = await connection(jana.id, otherTeam!.id, 'T-OTHER')
  const petrs = await connection(petr.id, team!.id, 'T-ACME')
  await prisma.commsResource.create({ data: { connectionId: mine.id, resourceType: 'channel', externalId: 'C1',
    name: 'launch', visibility: 'private' } })
  let minute = 0
  const event = (connectionId: string, canonical: string, text: string | null, extra: Record<string, unknown> = {}) =>
    prisma.commsEvent.create({ data: {
      organizationId: org.id, connectionId, canonicalMessageId: canonical, provider: 'slack',
      externalTenantId: 'T-ACME', conversationId: 'C1', messageId: `${canonical}.0`, eventType: 'message.created',
      occurredAt: new Date(Date.UTC(2026, 10, 17, 9, minute += 1)), contentText: text, visibility: 'private-channel',
      senderExternalId: 'U01JANA', ...extra,
    } })
  await event(mine.id, 'c1', 'Spuštění je v pátek')
  await event(mine.id, 'c2', 'Spuštění posunuto')
  await event(mine.id, 'c2', 'Spuštění posunuto na pondělí', { version: 2, editedAt: new Date(), messageId: 'c2.0' })
  await event(mine.id, 'c3', 'Rozpočet spuštění je tajný')
  await event(mine.id, 'c3', null, { version: 2, isDeleted: true, eventType: 'message.deleted', messageId: 'c3.0' })
  await event(mine.id, 'c4', 'Pátek mi sedí', { threadId: 'c1.0' })
  await event(mineElsewhere.id, 'c5', 'Spuštění jinde')
  await event(petrs.id, 'c6', 'Spuštění podle Petra')

  const consumedSources = createConsumedSourceSink()
  const context = {
    actorContext: {
      actionContext: { effectiveUserId: jana.id },
      actor: { actorId: jana.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team!.id },
    },
    agentId: randomUUID(), agentKind: 'personal_assistant',
    channel: { id: randomUUID(), organizationId: org.id, owningTeamId: team!.id },
    consumedSources, prisma,
  } as unknown as BuiltinToolRuntimeContext

  const search = JSON.parse((await runSlackMessagesSearchTool(context, { query: 'spuštění' })).outputPreview) as {
    messages: Array<{ messageId: string; text: string; conversation: string | null }>
  }
  assert.deepEqual(consumedSources.list(), [{ scopeType: 'user', scopeId: jana.id }])
  assert.deepEqual(search.messages.map((message) => [message.messageId, message.text]),
    [['c2.0', 'Spuštění posunuto na pondělí'], ['c1.0', 'Spuštění je v pátek']])
  assert.equal(search.messages[0]?.conversation, 'launch')
  const thread = JSON.parse((await runSlackThreadReadTool(context, { conversationId: 'C1', threadId: 'c1.0' }))
    .outputPreview) as { messages: Array<{ messageId: string }> }
  assert.deepEqual(thread.messages.map((message) => message.messageId), ['c1.0', 'c4.0'])
  const listed = JSON.parse((await runSlackConversationsListTool(context, {})).outputPreview) as {
    conversations: Array<{ id: string; name: string }>
  }
  assert.deepEqual(listed.conversations.map((conversation) => conversation.name), ['launch'])

  // Disconnecting the account ends the reads; nothing is recorded for a read that did not happen.
  await prisma.commsConnection.update({ where: { id: mine.id }, data: { status: 'disconnected' } })
  const after = { ...context, consumedSources: createConsumedSourceSink() } as BuiltinToolRuntimeContext
  await assert.rejects(runSlackMessagesSearchTool(after, {}), /No Slack workspace is connected/)
  assert.deepEqual(after.consumedSources?.list(), [])
})
