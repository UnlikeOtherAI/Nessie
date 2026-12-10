import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Channel, type Prisma } from '@prisma/client'
import { createPgPool } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runMessageHistoryTool } from '../../src/run/pa-tools/message-history.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

// `message_history({ threadId })` for a run with nobody behind it — a
// team-wide schedule acting as the agent. It reaches a conversation only
// through the rooms its channel-page read reaches, and in them only the room's
// own threads and the agent's own conversations (docs/standards/agent-communications.md).

/** The exact words a missing thread gets: every refusal must be indistinguishable from it. */
const REFUSED = { message: 'That conversation is not one you can read.' }
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 1, 9, minute, 0))
const cursorOf = (output: string): string | null => /nextBefore=(\S+)$/.exec(output)?.[1] ?? null
const bodiesOf = (output: string): string[] =>
  [...output.matchAll(/^ {3}(?!link=)(.+)$/gm)].map((match) => match[1]!)

const seed = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  const personId = randomUUID()
  const otherPersonId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: 'Agent thread history' } })
  for (const [id, displayName] of [[personId, 'Petra'], [otherPersonId, 'Quinn']] as const) {
    await prisma.user.create({ data: { id, displayName, email: `${id}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId: id, role: 'member' } })
  }
  const projectA = await prisma.project.create({ data: { organizationId, name: 'Team A home' } })
  const teamA = await prisma.team.create({ data: { projectId: projectA.id, name: 'Team A' } })
  const projectB = await prisma.project.create({ data: { organizationId, name: 'Team B home' } })
  const teamB = await prisma.team.create({ data: { projectId: projectB.id, name: 'Team B' } })
  await prisma.teamMember.createMany({ data: [
    { teamId: teamA.id, userId: personId }, { teamId: teamA.id, userId: otherPersonId },
    { teamId: teamB.id, userId: personId },
  ] })

  type RoomOptions = Pick<Prisma.ChannelUncheckedCreateInput,
    'visibility' | 'type' | 'dmKey' | 'deletedAt' | 'systemChannelType' | 'dashboardId'>
    & { team?: 'A' | 'B'; members?: string[] }
  const room = (label: string, extra: RoomOptions = {}) => {
    const { team = 'A', members = [], ...data } = extra
    return prisma.channel.create({ data: {
      organizationId, label, slug: `${label}-${randomUUID()}`,
      projectId: team === 'A' ? projectA.id : projectB.id, teamId: team === 'A' ? teamA.id : teamB.id,
      ...data, members: { create: members.map((userId) => ({ userId })) },
    } })
  }
  const snapshots = await room('snapshots', { visibility: 'public' })
  const planning = await room('planning', { visibility: 'protected', members: [personId] })
  const unbound = await room('unbound', { visibility: 'protected', members: [personId] })
  const deleted = await room('deleted', { visibility: 'public', deletedAt: at(0) })
  const siblingNews = await room('sibling-news', { visibility: 'public', team: 'B' })
  const peopleDm = await room('petra-quinn', {
    type: 'dm', visibility: 'private', dmKey: randomUUID(), members: [personId, otherPersonId],
  })
  const otherAgentDm = await room('petra-other', {
    type: 'dm', visibility: 'private', dmKey: randomUUID(), members: [personId],
  })
  const mailRoom = await room('mail', { systemChannelType: 'agent_email', visibility: 'private' })
  const dashboard = await prisma.dashboard.create({ data: {
    organizationId, projectId: projectA.id, title: 'Weekly numbers', createdByType: 'user', createdBy: personId,
  } })
  const dashboardChat = await room('dashboard-chat', { dashboardId: dashboard.id, visibility: 'public' })
  // A Clients activity room has no project; its team owns it.
  const clientsRoom = await prisma.channel.create({ data: {
    organizationId, label: 'clients', slug: `clients-${randomUUID()}`, teamId: teamA.id,
    systemChannelType: 'client_channel', visibility: 'private',
  } })

  const agent = await prisma.agent.create({ data: { name: 'Snapshot keeper', organizationId, teamId: teamA.id } })
  const otherAgent = await prisma.agent.create({ data: { name: 'Other agent', organizationId, teamId: teamA.id } })
  const privateAgent = await prisma.agent.create({ data: {
    name: 'Petra private', organizationId, teamId: teamA.id, visibility: 'private', ownerUserId: personId,
  } })
  // The agent is bound to every room it should reach and to the sibling-team
  // room, so only the team boundary keeps that one out.
  await prisma.agentBinding.createMany({ data: [
    snapshots, planning, deleted, siblingNews, mailRoom, dashboardChat, clientsRoom,
  ].map((channel) => ({ agentId: agent.id, channelId: channel.id })) })
  await prisma.agentBinding.createMany({ data: [planning, otherAgentDm]
    .map((channel) => ({ agentId: otherAgent.id, channelId: channel.id })) })
  const mailbox = await prisma.agentMailbox.create({ data: {
    organizationId, agentId: agent.id, teamId: teamA.id, address: `${randomUUID()}@agents.test`,
    channelId: mailRoom.id,
  } })

  const thread = (channelId: string, extra: { agentId?: string; startedByUserId?: string } = {}) =>
    prisma.thread.create({ data: { channelId, ...extra } })
  const threads = {
    snapshots: await thread(snapshots.id),
    snapshotsSide: await thread(snapshots.id),
    ownConversation: await thread(planning.id, { agentId: agent.id, startedByUserId: personId }),
    planningGeneral: await thread(planning.id),
    otherAgentConversation: await thread(planning.id, { agentId: otherAgent.id, startedByUserId: personId }),
    privateAgentConversation: await thread(planning.id, { agentId: privateAgent.id, startedByUserId: personId }),
    unbound: await thread(unbound.id),
    deleted: await thread(deleted.id),
    sibling: await thread(siblingNews.id),
    peopleDm: await thread(peopleDm.id),
    otherAgentDm: await thread(otherAgentDm.id),
    otherAgentDmConversation: await thread(otherAgentDm.id, { agentId: otherAgent.id, startedByUserId: personId }),
    mail: await thread(mailRoom.id),
    dashboardChat: await thread(dashboardChat.id),
    clients: await thread(clientsRoom.id),
  }
  await prisma.emailConversation.create({ data: {
    organizationId, mailboxId: mailbox.id, subject: 'Invoice', threadId: threads.mail.id, lastMessageAt: at(1),
  } })

  const post = (threadId: string, content: string, minute: number, extra: Record<string, unknown> = {}) =>
    prisma.message.create({ data: {
      threadId, role: 'assistant', agentId: agent.id, content, createdAt: at(minute), ...extra,
    } })
  for (const [index, label] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday'].entries()) {
    await post(threads.snapshots.id, `${label} snapshot`, index + 1)
  }
  await post(threads.snapshots.id, 'Thanks for the numbers', 5, { role: 'user', agentId: null, userId: personId })
  await post(threads.snapshots.id, 'hidden kickoff prompt', 6, { role: 'system', agentId: null })
  await post(threads.snapshots.id, 'a deleted snapshot', 7, { deletedAt: at(8) })
  await post(threads.snapshots.id, 'a restricted snapshot', 9, {
    basisScopes: { create: { organizationId, scopeId: personId, scopeType: 'user' } },
  })
  await post(threads.snapshotsSide.id, 'said in another thread of the room', 10)
  await post(threads.ownConversation.id, 'Petra asked for the plan', 11, {
    role: 'user', agentId: null, userId: personId,
  })
  await post(threads.planningGeneral.id, 'The planning room general line', 12, {
    role: 'user', agentId: null, userId: personId,
  })
  for (const [key, value] of Object.entries(threads)) {
    if (!['snapshots', 'snapshotsSide', 'ownConversation', 'planningGeneral'].includes(key)) {
      await post(value.id, `secret in ${key}`, 13, { role: 'user', agentId: null, userId: personId })
    }
  }

  return {
    organizationId, personId, otherPersonId, teamA, teamB, agent, mailbox,
    rooms: { snapshots, planning, siblingNews }, threads,
    cleanup: async () => {
      await prisma.agentMailbox.deleteMany({ where: { id: mailbox.id } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [personId, otherPersonId] } } })
    },
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

/** A team-wide schedule's run: it acts as the agent, with no person behind it. */
const agentRun = (prisma: PrismaClient, pool: unknown, s: Seed, room: Channel, teamId: string) => ({
  actorContext: AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: s.agent.id, roles: ['system'] },
    tenant: { organizationId: s.organizationId, teamId },
    actionContext: { requestId: randomUUID() },
  }),
  agentId: s.agent.id, agentKind: 'shared',
  channel: { ...room, owningTeamId: teamId },
  consumedSources: createConsumedSourceSink(),
  memoryCaptureConfig: { pool }, prisma,
  run: { id: randomUUID(), threadId: s.threads.snapshots.id },
}) as unknown as BuiltinToolRuntimeContext

/** A person's own run in the room. */
const personRun = async (prisma: PrismaClient, pool: unknown, s: Seed, userId: string, room: Channel) => ({
  actorContext: await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: s.organizationId, teamId: s.teamA.id },
    actionContext: { effectiveUserId: userId, requestId: randomUUID() },
  })),
  agentId: s.agent.id, agentKind: 'shared',
  channel: { ...room, owningTeamId: s.teamA.id },
  consumedSources: createConsumedSourceSink(),
  memoryCaptureConfig: { pool }, prisma,
  run: { id: randomUUID(), threadId: s.threads.snapshots.id },
}) as unknown as BuiltinToolRuntimeContext

const withSeed = (name: string, body: (prisma: PrismaClient, pool: unknown, s: Seed) => Promise<void>) =>
  runDatabaseTest(name, async (t) => {
    const prisma = new PrismaClient()
    const pool = createPgPool(process.env.DATABASE_URL!, { max: 2, min: 0 })
    const s = await seed(prisma)
    t.after(async () => {
      await s.cleanup()
      await prisma.$disconnect()
      await pool.end()
    })
    await body(prisma, pool, s)
  })

withSeed('an agent run pages a thread in a public room it is bound to', async (prisma, pool, s) => {
  // The schedule posts in another room it is bound to and was handed this thread.
  const context = agentRun(prisma, pool, s, s.rooms.planning, s.teamA.id)
  const seen: string[] = []
  let before: string | undefined
  for (let page = 0; page < 10; page += 1) {
    const result = await runMessageHistoryTool(context, {
      threadId: s.threads.snapshots.id, limit: 2, ...(before ? { before } : {}),
    })
    seen.push(...bodiesOf(result.outputPreview))
    const next = cursorOf(result.outputPreview)
    if (!next) break
    before = next
  }
  // The room's own rows only: no system prompt, deleted or basis-carrying row,
  // and nothing from the room's other thread.
  assert.deepEqual(seen, [
    'Thanks for the numbers', 'Thursday snapshot', 'Wednesday snapshot', 'Tuesday snapshot', 'Monday snapshot',
  ])
  // Public material is recorded organisation-wide, never as a channel scope.
  const sink = context.consumedSources!
  assert.deepEqual(sink.list(), [])
  assert.deepEqual(sink.privateConversationSources(), [])
  assert.deepEqual(sink.organizationWideReads().map((scope) => scope.scopeId), [s.organizationId])

  const own = await runMessageHistoryTool(agentRun(prisma, pool, s, s.rooms.planning, s.teamA.id), {
    threadId: s.threads.snapshots.id, mine: true,
  })
  assert.match(own.outputPreview, /newest first \(4\)/)
})

withSeed('an agent run reads its own conversation in a protected room and is stamped by it', async (prisma, pool, s) => {
  const context = agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  const read = await runMessageHistoryTool(context, { threadId: s.threads.ownConversation.id })
  assert.deepEqual(bodiesOf(read.outputPreview), ['Petra asked for the plan'])
  assert.deepEqual(context.consumedSources!.list(), [{ scopeId: s.rooms.planning.id, scopeType: 'channel' }])
  assert.deepEqual(context.consumedSources!.privateConversationSources(), [
    { sourceAuthorUserId: s.personId, sourceChannelId: s.rooms.planning.id },
  ])

  const general = await runMessageHistoryTool(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    threadId: s.threads.planningGeneral.id, channelId: s.rooms.planning.id,
  })
  assert.deepEqual(bodiesOf(general.outputPreview), ['The planning room general line'])
})

/** Each refusal reads exactly like a thread id that does not exist, and reads nothing. */
const assertRefusedLikeMissing = async (context: BuiltinToolRuntimeContext, threads: Record<string, string>) => {
  const notRefused: string[] = []
  for (const [label, threadId] of Object.entries({ missing: randomUUID(), ...threads })) {
    const outcome = await runMessageHistoryTool(context, { threadId }).then(() => null, (error: unknown) => error)
    if (!(outcome instanceof Error) || outcome.message !== REFUSED.message) notRefused.push(label)
  }
  assert.deepEqual(notRefused, [], 'each is refused in the words a missing thread gets')
  assert.deepEqual(context.consumedSources!.list(), [])
  assert.deepEqual(context.consumedSources!.privateConversationSources(), [])
}

withSeed('an agent run cannot reach rooms it is not bound to', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'protected room it is not bound to': s.threads.unbound.id,
    'a person\'s DM with another agent': s.threads.otherAgentDm.id,
    'their conversation with that agent': s.threads.otherAgentDmConversation.id,
    'a DM between people': s.threads.peopleDm.id,
  })
})

withSeed('an agent run cannot read another agent\'s conversation in a room it shares', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'a person\'s conversation with another agent': s.threads.otherAgentConversation.id,
    'a person\'s conversation with their private agent': s.threads.privateAgentConversation.id,
  })
})

withSeed('an agent run cannot open a Clients, deleted, dashboard or mail thread it is bound to', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'a Clients activity room': s.threads.clients.id,
    'a deleted room': s.threads.deleted.id,
    'a dashboard chat': s.threads.dashboardChat.id,
    'a mail conversation': s.threads.mail.id,
  })
})

withSeed('an agent run in team A cannot read team B', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'team B from team A': s.threads.sibling.id,
  })
})

withSeed('an agent run in team B cannot read team A', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.siblingNews, s.teamB.id), {
    'team A\'s public room from team B': s.threads.snapshots.id,
    'team A\'s own conversation from team B': s.threads.ownConversation.id,
  })
})

withSeed('an agent run cannot reopen a card, and a named room must hold the thread', async (prisma, pool, s) => {
  const context = agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  await assert.rejects(runMessageHistoryTool(context, { cardRef: randomUUID() }),
    /That card is unavailable in this conversation\./)
  await assert.rejects(runMessageHistoryTool(context, {
    threadId: s.threads.snapshots.id, channelId: s.rooms.planning.id,
  }), REFUSED)
})

withSeed('a person\'s run still reads by their own access', async (prisma, pool, s) => {
  const member = await personRun(prisma, pool, s, s.personId, s.rooms.planning)
  const read = await runMessageHistoryTool(member, { threadId: s.threads.planningGeneral.id })
  assert.deepEqual(bodiesOf(read.outputPreview), ['The planning room general line'])

  // Quinn is in the team but not in the protected room.
  const outsider = await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  await assert.rejects(runMessageHistoryTool(outsider, { threadId: s.threads.planningGeneral.id }), REFUSED)
})
