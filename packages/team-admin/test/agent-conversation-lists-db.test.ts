import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'
import { parseProjectId, type AgentConversationListFilter } from '@nessie/schemas'

import { AGENT_CONVERSATION_CANDIDATE_LIMIT } from '../src/agent-conversation-access.js'
import { loadConversationRecordForUser } from '../src/agent-conversation-records.js'
import { startAgentConversation } from '../src/agent-conversation-start.js'
import { listAgentConversationsForUser, listAgentConversationSummariesForUser } from '../src/agent-conversation-tickets.js'
import { listConversationSources } from '../src/agent-conversation-sources.js'
import { ensurePrivateAgentHome } from '../src/private-agent-home.js'
import { withSourceRoom, createSourceTrigger, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * Conversation lists organised by what they are about
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1 "Seen when it
 * first speaks", "Titles"; D2 "Tickets tab", "Access"), on real Postgres.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type ListOptions = {
  channelId?: string
  filter?: AgentConversationListFilter
  limit?: number
  search?: string
  teamId?: string
  userId?: string
  cursor?: string
}

/** The agent is the team's and everyone is in it, as UOA would say; the DM is still only its person's. */
const joined = new WeakSet<SourceSeed>()
const joinTeam = async (prisma: PrismaClient, seed: SourceSeed) => {
  if (joined.has(seed)) return
  joined.add(seed)
  await prisma.agent.update({ where: { id: seed.agentId }, data: { teamId: seed.teamId } })
  await prisma.teamMember.createMany({ data: [seed.personId, seed.teammateId, seed.adminId].map((userId) => ({
    teamId: seed.teamId, userId, role: userId === seed.adminId ? 'admin' : 'member',
  })) })
}

const list = async (prisma: PrismaClient, seed: SourceSeed, options: ListOptions = {}) => {
  await joinTeam(prisma, seed)
  const page = await listAgentConversationsForUser(prisma, {
    agentId: seed.agentId, organizationId: seed.organizationId,
    teamId: options.teamId ?? seed.teamId, userId: options.userId ?? seed.personId,
    channelId: options.channelId, filter: options.filter, limit: options.limit, search: options.search,
    cursor: options.cursor,
  })
  return page
}

/** Every row of a list, page after page. */
const listAll = async (prisma: PrismaClient, seed: SourceSeed, options: ListOptions = {}) => {
  const rows: string[] = []
  let cursor: string | undefined
  do {
    const page = await list(prisma, seed, { ...options, limit: 100, ...(cursor ? { cursor } : {}) })
    rows.push(...ids(page))
    cursor = page?.meta.hasMore ? page.meta.nextCursor ?? undefined : undefined
  } while (cursor)
  return rows
}

const ids = (page: Awaited<ReturnType<typeof list>>) => page?.data.map((row) => row.id) ?? []

let clock = Date.parse('2026-12-01T00:00:00Z')
const at = () => new Date(clock += 1000)

const say = (prisma: PrismaClient, threadId: string, content = 'hello', role: 'user' | 'assistant' = 'user') =>
  prisma.message.create({ data: { threadId, content, role, createdAt: at() } })

const kickoff = (prisma: PrismaClient, threadId: string) =>
  prisma.message.create({ data: { threadId, content: 'Run the check.', role: 'system', createdAt: at() } })

const conversation = (prisma: PrismaClient, seed: SourceSeed, data: Partial<Prisma.ThreadUncheckedCreateInput> = {}) =>
  prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId, startedByUserId: seed.personId, ...data } })

runDatabaseTest('a conversation is listed and ordered only by what was visibly said in it', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await say(prisma, seed.chatId, 'first chat')
    const bound = await conversation(prisma, seed)
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: bound.id })

    // Opened with its trigger and fired silently: a hidden kickoff only.
    await kickoff(prisma, bound.id)
    let page = await list(prisma, seed, { channelId: seed.dmId })
    assert.deepEqual(ids(page), [seed.chatId], 'a silent fire does not list a conversation')

    await say(prisma, bound.id, 'Here is the weekly review.', 'assistant')
    await say(prisma, seed.secondChatId, 'later chat')
    page = await list(prisma, seed, { channelId: seed.dmId })
    assert.deepEqual(ids(page), [seed.secondChatId, bound.id, seed.chatId])

    // Another silent sweep does not lift it above the chat spoken in since.
    await kickoff(prisma, bound.id)
    page = await list(prisma, seed, { channelId: seed.dmId })
    assert.deepEqual(ids(page), [seed.secondChatId, bound.id, seed.chatId], 'a silent fire does not lift a conversation')

    const record = page!.data.find((row) => row.id === bound.id)!
    assert.deepEqual(record.source, { kind: 'schedule' })
    assert.equal(record.title, 'Scheduled updates')
    assert.equal(record.titleIsDefault, false, 'a source label is no "New conversation" default')
    assert.equal(record.titleFrom, 'sourceLabel')
    assert.equal(page!.data.find((row) => row.id === seed.chatId)!.source, null)

    const ongoing = await list(prisma, seed, { channelId: seed.dmId, filter: { bound: 'only' } })
    assert.deepEqual(ids(ongoing), [bound.id])
    const chats = await list(prisma, seed, { channelId: seed.dmId, filter: { bound: 'exclude' } })
    assert.deepEqual(ids(chats), [seed.secondChatId, seed.chatId])
  })
})

runDatabaseTest('a title search finds only what has been spoken in', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const silent = await conversation(prisma, seed, { title: 'Quarterly costs' })
    await kickoff(prisma, silent.id)
    assert.deepEqual(ids(await list(prisma, seed, { search: 'quarterly' })), [])
    await say(prisma, silent.id, 'Costs are up.', 'assistant')
    assert.deepEqual(ids(await list(prisma, seed, { search: 'quarterly' })), [silent.id])
  })
})

runDatabaseTest('a quiet private home follows its agent name only for the owner in the selected team', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await joinTeam(prisma, seed)
    const { organizationId, teamId, personId: ownerUserId } = seed
    const agent = await prisma.agent.create({ data: {
      name: 'Private draft', organizationId, teamId, ownerUserId, visibility: 'private',
    } })
    const input = { agentId: agent.id, organizationId, teamId, userId: ownerUserId }
    const channelId = await ensurePrivateAgentHome(prisma, { ...input, ownerUserId, label: agent.name })
    await prisma.agent.update({ where: { id: agent.id }, data: { name: 'Delivery lead' } })
    const page = await listAgentConversationsForUser(prisma, input)
    const general = page?.data.find((row) => row.channel.id === channelId && row.isGeneral)
    assert.ok(general)
    assert.equal(general.lastActivityAt, null)
    assert.equal(general.title, 'Delivery lead')
    assert.equal(general.channel.label, 'Delivery lead')
    assert.deepEqual(ids(await listAgentConversationsForUser(prisma, { ...input, search: 'Private draft' })), [])
    const summaries = await listAgentConversationSummariesForUser(prisma, { ...input, search: 'delivery' })
    assert.deepEqual(summaries?.data.map((row) => row.title), ['Delivery lead'])
    const single = await loadConversationRecordForUser(prisma, { ...input, threadId: general.id })
    assert.equal(single?.title, general.title)
    for (const viewer of [{ userId: seed.adminId }, { teamId: seed.otherTeamId }]) {
      assert.deepEqual(ids(await listAgentConversationsForUser(prisma, { ...input, ...viewer, search: 'delivery' })), [])
    }
  })
})

runDatabaseTest('a shared agent rename preserves authored conversation and room names', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await joinTeam(prisma, seed)
    await say(prisma, seed.chatId)
    await prisma.thread.update({ where: { id: seed.chatId }, data: { title: 'Scout' } })
    await prisma.agent.update({ where: { id: seed.agentId }, data: { name: 'Expeditions' } })
    const page = await list(prisma, seed)
    assert.equal(page?.data.find((row) => row.id === seed.generalId)?.title, 'Expeditions')
    const named = page?.data.find((row) => row.id === seed.chatId)
    assert.equal(named?.title, 'Scout')
    assert.equal(named?.channel.label, 'Expeditions')
    assert.deepEqual(ids(await list(prisma, seed, { search: 'scout' })), [seed.chatId])
    assert.deepEqual(ids(await list(prisma, seed, { search: 'expeditions' })), [seed.generalId])
    await prisma.channel.update({ where: { id: seed.dmId }, data: { label: 'Base camp', slug: 'base-camp' } })
    assert.deepEqual(ids(await list(prisma, seed, { search: 'expeditions' })), [])
    const renamed = await list(prisma, seed, { search: 'base camp' })
    assert.equal(renamed?.data.find((row) => row.id === seed.generalId)?.title, 'Base camp')
    assert.deepEqual(ids(await list(prisma, seed, { search: 'scout' })), [seed.chatId])
  })
})

runDatabaseTest('New conversation never hands back a bound conversation', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await prisma.thread.deleteMany({ where: { id: { in: [seed.chatId, seed.secondChatId] } } })
    const bound = await conversation(prisma, seed)
    await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: bound.id, kind: 'crm_watches',
    } })
    await joinTeam(prisma, seed)
    const start = () => startAgentConversation(prisma, {
      agentId: seed.agentId, channelId: seed.dmId, organizationId: seed.organizationId,
      startedByUserId: seed.personId, teamId: seed.teamId,
    })
    const first = await start()
    assert.equal(first.kind, 'created')
    assert.notEqual(first.kind === 'created' ? first.thread.id : null, bound.id)
    const second = await start()
    assert.equal(second.kind, 'reused', 'the person\'s own empty chat is still handed back')
    assert.equal(second.kind === 'reused' ? second.thread.id : null, first.kind === 'created' ? first.thread.id : null)
    // Only hidden rows in it: the list leaves it out as empty, so the button reuses it.
    const firstId = first.kind === 'created' ? first.thread.id : ''
    await kickoff(prisma, firstId)
    await prisma.message.create({ data: { threadId: firstId, role: 'user', content: 'gone', deletedAt: at() } })
    assert.ok(!ids(await list(prisma, seed, { channelId: seed.dmId })).includes(firstId), 'the list calls it empty')
    const third = await start()
    assert.equal(third.kind === 'reused' ? third.thread.id : null, firstId, 'and so does the button')
  })
})

/** A ticket of `projectId` and the agent's work thread for it in `channelId`, spoken in. */
const ticketThread = async (
  prisma: PrismaClient,
  seed: SourceSeed,
  input: { channelId: string; projectId: string; triggerId: string },
) => {
  const task = await prisma.task.create({ data: {
    organizationId: seed.organizationId, projectId: input.projectId, title: 'Ticket',
  } })
  const thread = await prisma.thread.create({ data: {
    channelId: input.channelId, agentId: seed.agentId,
    metadata: { triggerId: input.triggerId, taskId: task.id },
  } })
  await prisma.agentTicketWork.create({ data: {
    organizationId: seed.organizationId, agentId: seed.agentId, taskId: task.id, projectId: input.projectId,
    threadId: thread.id, triggerId: input.triggerId, status: 'active',
  } })
  await say(prisma, thread.id, 'Working on it.', 'assistant')
  return thread.id
}

runDatabaseTest('120 ticket threads leave the first page all chats; the Tickets tab finds them by project through the ticket gate', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const chats: string[] = []
    for (let index = 0; index < 35; index += 1) {
      const chat = await conversation(prisma, seed, { title: `Chat ${index}` })
      await say(prisma, chat.id, `chat ${index}`)
      chats.push(chat.id)
    }
    const trigger = await createSourceTrigger(prisma, seed, { type: 'event', config: {}, name: 'Tickets' })
    const otherProject = await prisma.project.create({ data: { name: 'Hidden', organizationId: seed.organizationId } })
    const tickets: string[] = []
    for (let index = 0; index < 120; index += 1) {
      tickets.push(await ticketThread(prisma, seed, { channelId: seed.dmId, projectId: seed.projectId,
        triggerId: trigger.id }))
    }

    const first = await list(prisma, seed, { limit: 30 })
    assert.equal(first!.data.length, 30, 'the page is whole')
    assert.ok(first!.data.every((row) => !row.ticket), 'no ticket thread is listed as a conversation')
    const room = await list(prisma, seed, { channelId: seed.dmId, limit: 30 })
    assert.deepEqual(ids(room), [...chats].reverse().slice(0, 30))

    const work = await list(prisma, seed, {
      filter: { work: 'ticket', projectId: parseProjectId(seed.projectId) }, limit: 50,
    })
    assert.equal(work!.data.length, 50, 'a filtered page is whole too')
    assert.ok(work!.data.every((row) => tickets.includes(row.id)))
    assert.equal(work!.meta.hasMore, true)

    // Another project's ticket in the agent's work: the person is no member of it.
    await prisma.team.create({ data: { name: 'Hidden team', projectId: otherProject.id } })
    const hidden = await ticketThread(prisma, seed, { channelId: seed.dmId, projectId: otherProject.id,
      triggerId: trigger.id })
    const allTickets = await listAll(prisma, seed, { filter: { work: 'ticket' } })
    assert.equal(new Set(allTickets).size, 120)
    assert.ok(!allTickets.includes(hidden), 'a ticket this reader may not read is not listed')

    // Revoked: the person leaves the project.
    await prisma.projectMember.deleteMany({ where: { projectId: seed.projectId, userId: seed.personId } })
    const revoked = await list(prisma, seed, { filter: { work: 'ticket', projectId: parseProjectId(seed.projectId) } })
    assert.deepEqual(ids(revoked), [], 'withdrawn access withdraws the Tickets tab')
  })
})

runDatabaseTest('a project conversation is named by the project only while this reader may open it', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const bound = await conversation(prisma, seed)
    await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: bound.id, kind: 'project', projectId: seed.projectId,
    } })
    await say(prisma, bound.id, 'Started work on a ticket.', 'assistant')
    const project = await prisma.project.findUniqueOrThrow({ where: { id: seed.projectId }, select: { name: true } })

    let row = (await list(prisma, seed, { channelId: seed.dmId }))!.data.find((record) => record.id === bound.id)!
    assert.equal(row.title, project.name)
    assert.equal(row.titleIsDefault, false)
    assert.equal(row.titleFrom, 'projectName')
    assert.deepEqual(row.source, { kind: 'project', projectId: seed.projectId })
    assert.deepEqual(ids(await list(prisma, seed, { search: project.name.slice(0, 6) })), [bound.id],
      'searchable by the project name it is shown under')

    await joinTeam(prisma, seed)
    const summaries = await listAgentConversationSummariesForUser(prisma, {
      agentId: seed.agentId, organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.personId,
      channelId: seed.dmId,
    })
    assert.equal(summaries!.data.find((record) => record.id === bound.id)!.title, project.name)

    await prisma.projectMember.deleteMany({ where: { projectId: seed.projectId, userId: seed.personId } })
    row = (await list(prisma, seed, { channelId: seed.dmId }))!.data.find((record) => record.id === bound.id)!
    assert.equal(row.title, 'Project work')
    assert.equal(row.titleIsDefault, false)
    assert.equal(row.titleFrom, 'sourceLabel')
    assert.deepEqual(row.source, { kind: 'project' }, 'no project id once access is withdrawn')
    assert.deepEqual(ids(await list(prisma, seed, { search: project.name.slice(0, 6) })), [],
      'nor found by a name the reader no longer sees')
  })
})

runDatabaseTest('another person and another team see none of the DM\'s rows', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const bound = await conversation(prisma, seed)
    await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: bound.id, kind: 'project', projectId: seed.projectId,
    } })
    await say(prisma, bound.id, 'news', 'assistant')
    await say(prisma, seed.chatId)
    await prisma.projectMember.create({ data: { projectId: seed.projectId, userId: seed.teammateId } })
    const teammate = await list(prisma, seed, { userId: seed.teammateId })
    assert.ok(!ids(teammate).includes(bound.id) && !ids(teammate).includes(seed.chatId))
    const project = await prisma.project.findUniqueOrThrow({ where: { id: seed.projectId }, select: { name: true } })
    assert.deepEqual(ids(await list(prisma, seed, { userId: seed.teammateId, search: project.name })), [])
    const admin = await list(prisma, seed, { userId: seed.adminId })
    assert.ok(!ids(admin).includes(bound.id), 'an organisation admin does not read another person\'s DM')
    const otherTeam = await list(prisma, seed, { teamId: seed.otherTeamId })
    assert.ok(!ids(otherTeam).includes(bound.id) && !ids(otherTeam).includes(seed.chatId))
  })
})

runDatabaseTest('a thousand conversations nobody has spoken in do not crowd a chat out of the candidate window', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await say(prisma, seed.chatId, 'still here')
    await prisma.thread.createMany({ data: Array.from({ length: AGENT_CONVERSATION_CANDIDATE_LIMIT }, () => ({
      channelId: seed.dmId, agentId: seed.agentId, startedByUserId: seed.personId,
    })) })
    assert.deepEqual(ids(await list(prisma, seed, { channelId: seed.dmId })), [seed.chatId])
  })
})

runDatabaseTest('Chats is the exact complement of Ongoing, General included', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const bound = await conversation(prisma, seed)
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: bound.id })
    await say(prisma, bound.id, 'Weekly review.', 'assistant')
    await say(prisma, seed.generalId, 'hello all')
    await say(prisma, seed.chatId)
    for (const channelId of [seed.dmId, undefined]) {
      const all = await listAll(prisma, seed, { ...(channelId ? { channelId } : {}) })
      const only = await listAll(prisma, seed, { ...(channelId ? { channelId } : {}), filter: { bound: 'only' } })
      const exclude = await listAll(prisma, seed, { ...(channelId ? { channelId } : {}), filter: { bound: 'exclude' } })
      assert.deepEqual([...only, ...exclude].sort(), [...all].sort(), 'together they are the whole list')
      assert.ok(!only.some((id) => exclude.includes(id)), 'and never both')
      assert.ok(only.includes(bound.id) && !exclude.includes(bound.id))
      if (all.includes(seed.generalId)) assert.ok(exclude.includes(seed.generalId), 'General is a chat, never Ongoing')
    }
  })
})

runDatabaseTest('ticket work is admitted as opening it is: both projects, by membership, in every room', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await prisma.channelMember.createMany({ data: [seed.personId, seed.adminId].map((userId) => ({
      channelId: seed.roomId, userId,
    })), skipDuplicates: true })
    const trigger = await createSourceTrigger(prisma, seed, { type: 'event', config: {}, name: 'Tickets' })
    const work = await ticketThread(prisma, seed, { channelId: seed.roomId, projectId: seed.projectId,
      triggerId: trigger.id })
    const tickets = (userId: string, projectId = seed.projectId) => list(prisma, seed, {
      userId, filter: { work: 'ticket', projectId: parseProjectId(projectId) },
    })
    const record = (userId: string) => loadConversationRecordForUser(prisma, {
      organizationId: seed.organizationId, teamId: seed.teamId, threadId: work, userId,
    })
    assert.deepEqual(ids(await tickets(seed.personId)), [work])
    assert.ok(await record(seed.personId), 'a member of the project reads the work thread record')

    // An organisation admin reaches every project of the team, but ticket
    // work opens by membership: not listed, not read, though the room is theirs.
    assert.deepEqual(ids(await tickets(seed.adminId)), [], 'an admin who is no member does not list the work')
    assert.equal(await record(seed.adminId), null, 'nor read it directly')

    // The ticket moves to a project the person is no member of.
    const moved = await prisma.project.create({ data: { name: 'Moved', organizationId: seed.organizationId } })
    const task = await prisma.agentTicketWork.findFirstOrThrow({ where: { threadId: work }, select: { taskId: true } })
    await prisma.task.update({ where: { id: task.taskId }, data: { projectId: moved.id } })
    assert.deepEqual(ids(await tickets(seed.personId)), [], 'the ticket\'s current project counts too')
    assert.equal(await record(seed.personId), null)
    assert.deepEqual(ids(await tickets(seed.personId, moved.id)), [], 'a project the reader may not open lists nothing')
  })
})

runDatabaseTest('with several sources the project wins, then other bindings, then triggers', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const both = await conversation(prisma, seed)
    await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: both.id, kind: 'project', projectId: seed.projectId,
    } })
    // Made later and reporting since: neither lets a trigger or another binding take the project's place.
    await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: both.id, kind: 'crm_watches',
    } })
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: both.id })
    await say(prisma, both.id, 'Weekly review.', 'assistant')

    // A source key is held once per room and agent, so the second conversation's binding is another kind.
    const watched = await conversation(prisma, seed)
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: watched.id })
    await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: watched.id, kind: 'newsletter_subscribers',
    } })
    await say(prisma, watched.id, 'A record changed.', 'assistant')

    const rows = (await list(prisma, seed, { channelId: seed.dmId }))!.data
    assert.equal(rows.find((row) => row.id === both.id)!.source?.kind, 'project')
    assert.equal(rows.find((row) => row.id === watched.id)!.source?.kind, 'newsletter_subscribers')
  })
})

runDatabaseTest('the list, the note and the move read one loader: same order, same project rule', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const thread = await conversation(prisma, seed)
    const viewer = { organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.personId }
    // A pending one-off is listed as reporting here, but never makes the chat a standing conversation.
    const at = new Date(Date.now() + 3_600_000)
    const oneOff = await createSourceTrigger(prisma, seed, { targetThreadId: thread.id, nextRunAt: at,
      config: { mode: 'once', at: at.toISOString(), createdByUserId: seed.personId } })
    await say(prisma, thread.id, 'Reminder set.', 'assistant')
    assert.deepEqual((await listConversationSources(prisma, { viewer, threadId: thread.id }))!.map((s) => s.id),
      [oneOff.id])
    assert.equal((await list(prisma, seed, { channelId: seed.dmId }))!.data.find((row) => row.id === thread.id)!
      .source, null, 'no standing source')

    const older = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: thread.id })
    const newer = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: thread.id })
    await prisma.agentTrigger.update({ where: { id: older.id }, data: { createdAt: new Date(Date.now() - 60_000) } })
    await prisma.agentTrigger.update({ where: { id: oneOff.id }, data: { createdAt: new Date(Date.now() - 120_000) } })
    const watches = await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: thread.id, kind: 'crm_watches',
    } })
    const project = await prisma.agentConversationBinding.create({ data: {
      channelId: seed.dmId, agentId: seed.agentId, threadId: thread.id, kind: 'project', projectId: seed.projectId,
    } })
    const listed = (await listConversationSources(prisma, { viewer, threadId: thread.id }))!
    assert.deepEqual(listed.map((s) => s.id), [project.id, watches.id, newer.id, older.id, oneOff.id],
      'project, other bindings, then triggers; newest first in each')
    const row = (await list(prisma, seed, { channelId: seed.dmId }))!.data.find((r) => r.id === thread.id)!
    assert.equal(row.source?.kind, listed[0]!.kind, 'the list\'s source is the loader\'s first standing one')

    // Project access is membership now, for every reader: an organisation admin's reach names nothing more.
    await prisma.projectMember.deleteMany({ where: { projectId: seed.projectId, userId: seed.personId } })
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: seed.organizationId, userId: seed.personId } }, data: { role: 'admin' } })
    const asAdmin = (await listConversationSources(prisma, { viewer: { ...viewer, isOrganizationAdmin: true },
      threadId: thread.id }))!.find((s) => s.id === project.id)!
    assert.equal(asAdmin.name, null)
    assert.equal(asAdmin.projectId, null)
    assert.deepEqual((await list(prisma, seed, { channelId: seed.dmId }))!.data.find((r) => r.id === thread.id)!
      .source, { kind: 'project' })
  })
})
