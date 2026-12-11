import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createPgPool } from '@nessie/runtime'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runMessageHistoryTool } from '../../src/run/pa-tools/message-history.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

const at = (minute: number): Date => new Date(Date.UTC(2026, 8, 27, 9, minute, 0))

const cursorOf = (output: string): string | null =>
  /nextBefore=(\S+)$/.exec(output)?.[1] ?? null

runDatabaseTest('message_history pages a conversation in order and reads only what a search may', async (t) => {
  const prisma = new PrismaClient()
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 2, min: 0 })
  const organizationId = randomUUID()
  const userId = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
    await pool.end()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Message history test' } })
  await prisma.user.create({ data: { id: userId, displayName: 'Reader', email: `${userId}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId } })
  const channel = await prisma.channel.create({ data: {
    organizationId, projectId: project.id, teamId: team.id, label: 'jokes', slug: 'jokes',
    visibility: 'protected', members: { create: { userId } },
  } })
  const elsewhere = await prisma.channel.create({ data: {
    organizationId, projectId: project.id, teamId: team.id, label: 'elsewhere', slug: 'elsewhere',
    visibility: 'private',
  } })
  // An ordinary agent is in its team; one in no team is visible to nobody, so
  // the person-side thread rule would hide its room's thread from them.
  const agent = await prisma.agent.create({ data: { name: 'Joker', organizationId, role: 'comedian', teamId: team.id } })
  // A shared agent reads where it is bound and the person asking may read. It
  // is bound to both rooms; the person is in one.
  await prisma.agentBinding.createMany({ data: [
    { agentId: agent.id, channelId: channel.id },
    { agentId: agent.id, channelId: elsewhere.id },
  ] })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const otherThread = await prisma.thread.create({ data: { channelId: elsewhere.id } })

  const post = (content: string, minute: number, extra: Record<string, unknown> = {}) =>
    prisma.message.create({ data: {
      threadId: thread.id, role: 'assistant', agentId: agent.id, content, createdAt: at(minute), ...extra,
    } })
  await post('joke one', 1)
  await post('joke two', 2)
  // Two rows in the same millisecond: the cursor has to break the tie by id,
  // or paging across them skips one or reads one twice.
  await post('joke three', 3)
  await post('joke four', 3)
  await prisma.message.create({ data: {
    threadId: thread.id, role: 'user', userId, content: 'you already had that one', createdAt: at(4),
  } })
  await post('joke five', 5)
  await prisma.message.create({ data: {
    threadId: thread.id, role: 'system', content: 'hidden kickoff prompt', createdAt: at(6),
  } })
  await post('a deleted joke', 7, { deletedAt: at(8) })
  await post('a restricted joke', 9, {
    basisScopes: { create: { organizationId, scopeId: userId, scopeType: 'user' } },
  })
  await prisma.message.create({ data: {
    threadId: otherThread.id, role: 'user', userId, content: 'said somewhere else', createdAt: at(10),
  } })

  const context = {
    actorContext: await prepareLocalFixtureActor(prisma, {
      actor: { actorType: 'user', actorId: userId, roles: ['member'] }, tenant: { organizationId, teamId: team.id },
      actionContext: { effectiveUserId: userId, requestId: randomUUID() },
    }),
    agentKind: 'shared', agentId: agent.id,
    personDisplays: createLivePersonDisplayResolver(),
    channel, consumedSources: createConsumedSourceSink(), memoryCaptureConfig: { pool }, prisma,
    // The run the cursors are sealed to.
    run: { id: randomUUID(), threadId: thread.id },
  } as unknown as BuiltinToolRuntimeContext

  // Page through the whole conversation two at a time.
  const seen: string[] = []
  let before: string | undefined
  for (let page = 0; page < 10; page += 1) {
    const result = await runMessageHistoryTool(context, { limit: 2, ...(before ? { before } : {}) })
    for (const match of result.outputPreview.matchAll(/^ {3}(?!link=)(.+)$/gm)) seen.push(match[1]!)
    const next = cursorOf(result.outputPreview)
    if (!next) break
    before = next
  }
  assert.equal(seen.length, 6)
  assert.deepEqual(seen.slice(0, 2), ['joke five', 'you already had that one'])
  assert.deepEqual([...seen.slice(2, 4)].sort(), ['joke four', 'joke three'])
  assert.deepEqual(seen.slice(4), ['joke two', 'joke one'])

  const mine = await runMessageHistoryTool(context, { mine: true })
  assert.match(mine.outputPreview, /newest first \(5\)/)
  assert.ok(!mine.outputPreview.includes('you already had that one'))
  assert.match(mine.outputPreview, /No earlier messages\.$/)

  for (const hidden of ['hidden kickoff prompt', 'a deleted joke', 'a restricted joke', 'said somewhere else']) {
    assert.ok(!seen.includes(hidden))
    assert.ok(!mine.outputPreview.includes(hidden))
  }

  const refused = await runMessageHistoryTool(context, { channelId: elsewhere.id })
  assert.equal(refused.outputPreview, 'That conversation is not one you can read.')
})
