import { randomUUID } from 'node:crypto'
import { PrismaClient, type Channel, type Prisma } from '@prisma/client'
import { createPgPool } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

// One team-wide agent ("Snapshot keeper") and two people in team A, Petra and
// Quinn, with every kind of room `message_history` might be pointed at. Shared
// by the thread read (`agent-thread-history.test.ts`) and the page read
// (`agent-page-history.test.ts`), which must admit the same threads.

/** The exact words a missing thread gets: every refusal must be indistinguishable from it. */
export const NOT_READABLE = 'That conversation is not one you can read.'
export const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 1, 9, minute, 0))
export const cursorOf = (output: string): string | null => /nextBefore=(\S+)$/.exec(output)?.[1] ?? null
export const bodiesOf = (output: string): string[] =>
  [...output.matchAll(/^ {3}(?!link=)(.+)$/gm)].map((match) => match[1]!)

/** Threads whose only message is `secret in <key>`: none is readable by the agent's own run. */
export const SECRET_THREADS = [
  'privateAgentPublic', 'otherAgentConversation', 'privateAgentConversation', 'unbound', 'deleted', 'sibling',
  'peopleDm', 'otherAgentDm', 'otherAgentDmConversation', 'mail', 'privateMail', 'dashboardChat', 'clients',
] as const

export const seedHistoryFixture = async (prisma: PrismaClient) => {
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
  const ledger = await room('ledger', { visibility: 'public' })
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
  // Petra's private agent's mailbox room. Quinn is still listed in it, the
  // stale participation a mailbox's own reader rule exists to overrule.
  const privateMailRoom = await room('petra-private-mail', {
    systemChannelType: 'agent_email', visibility: 'private', members: [personId, otherPersonId],
  })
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
  // The organisation's Personal Assistant and Petra's home with it.
  const assistant = await prisma.agent.create({ data: {
    name: 'Assistant', organizationId, systemManaged: true, agentKind: 'personal_assistant',
    surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user',
  } })
  const home = await room('petra-assistant', {
    type: 'dm', visibility: 'private', dmKey: randomUUID(), members: [personId],
  })
  await prisma.agentBinding.create({ data: { agentId: assistant.id, channelId: home.id, principalUserId: personId } })
  // The agent is bound to every room it should reach and to the sibling-team
  // room, so only the team boundary keeps that one out.
  await prisma.agentBinding.createMany({ data: [
    snapshots, ledger, planning, deleted, siblingNews, mailRoom, privateMailRoom, dashboardChat, clientsRoom,
  ].map((channel) => ({ agentId: agent.id, channelId: channel.id })) })
  await prisma.agentBinding.createMany({ data: [planning, otherAgentDm]
    .map((channel) => ({ agentId: otherAgent.id, channelId: channel.id })) })
  const mailbox = await prisma.agentMailbox.create({ data: {
    organizationId, agentId: agent.id, teamId: teamA.id, address: `${randomUUID()}@agents.test`,
    channelId: mailRoom.id,
  } })
  const privateMailbox = await prisma.agentMailbox.create({ data: {
    organizationId, agentId: privateAgent.id, teamId: teamA.id, principalUserId: personId,
    address: `${randomUUID()}@agents.test`, channelId: privateMailRoom.id,
  } })

  const thread = (channelId: string, extra: { agentId?: string; startedByUserId?: string } = {}) =>
    prisma.thread.create({ data: { channelId, ...extra } })
  const threads = {
    snapshots: await thread(snapshots.id),
    snapshotsSide: await thread(snapshots.id),
    // A private agent's trigger thread lives in the room its trigger posts to.
    privateAgentPublic: await thread(snapshots.id, { agentId: privateAgent.id }),
    ledger: await thread(ledger.id),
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
    privateMail: await thread(privateMailRoom.id),
    dashboardChat: await thread(dashboardChat.id),
    clients: await thread(clientsRoom.id),
    home: await thread(home.id, { agentId: assistant.id, startedByUserId: personId }),
  }
  await prisma.emailConversation.createMany({ data: [
    { organizationId, mailboxId: mailbox.id, subject: 'Invoice', threadId: threads.mail.id, lastMessageAt: at(1) },
    { organizationId, mailboxId: privateMailbox.id, subject: 'Doctor', threadId: threads.privateMail.id,
      lastMessageAt: at(1) },
  ] })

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
  await post(threads.home.id, 'Petra asked her assistant', 12, { role: 'user', agentId: null, userId: personId })
  for (const key of SECRET_THREADS) {
    await post(threads[key].id, `secret in ${key}`, 13, { role: 'user', agentId: null, userId: personId })
  }

  return {
    organizationId, personId, otherPersonId, teamA, teamB, agent, otherAgent, privateAgent, assistant,
    rooms: {
      snapshots, ledger, planning, deleted, siblingNews, mailRoom, privateMailRoom, dashboardChat, clientsRoom, home,
    },
    threads, post,
    cleanup: async () => {
      await prisma.agentMailbox.deleteMany({ where: { id: { in: [mailbox.id, privateMailbox.id] } } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [personId, otherPersonId] } } })
    },
  }
}

export type HistoryFixture = Awaited<ReturnType<typeof seedHistoryFixture>>

type Pool = ReturnType<typeof createPgPool>

/** A team-wide schedule's run: it acts as the agent, with no person behind it. */
export const agentRun = (prisma: PrismaClient, pool: Pool, s: HistoryFixture, room: Channel, teamId: string) => ({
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

/** A person's own run with the agent (or, as `assistant`, with their Personal Assistant), in the room. */
export const personRun = async (
  prisma: PrismaClient, pool: Pool, s: HistoryFixture, userId: string, room: Channel, as: 'agent' | 'assistant' = 'agent',
) => ({
  actorContext: await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: s.organizationId, teamId: s.teamA.id },
    actionContext: { effectiveUserId: userId, requestId: randomUUID() },
  })),
  ...(as === 'agent'
    ? { agentId: s.agent.id, agentKind: 'shared' }
    : { agentId: s.assistant.id, agentKind: 'personal_assistant' }),
  channel: { ...room, owningTeamId: s.teamA.id },
  consumedSources: createConsumedSourceSink(),
  memoryCaptureConfig: { pool }, prisma,
  run: { id: randomUUID(), threadId: s.threads.snapshots.id },
}) as unknown as BuiltinToolRuntimeContext

export const withHistoryFixture = (
  name: string, body: (prisma: PrismaClient, pool: Pool, s: HistoryFixture) => Promise<void>,
) => runDatabaseTest(name, async (t) => {
  const prisma = new PrismaClient()
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 2, min: 0 })
  const s = await seedHistoryFixture(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
    await pool.end()
  })
  await body(prisma, pool, s)
})
