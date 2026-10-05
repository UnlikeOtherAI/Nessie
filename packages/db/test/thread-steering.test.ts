import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  AGENT_REMINDER_PURPOSE,
  parseOrganizationId,
  PERSON_MESSAGE_AUTHORSHIP,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { claimThreadRunOrPend, drainPendingThreadMessages } from '../src/thread-serialization.js'
import {
  claimSteeringMessages,
  findSteeringCandidates,
  steeredMessageIdsOfRun,
} from '../src/thread-steering.js'

// Which waiting rows a working run may take mid-run, and what taking them
// leaves behind (docs/standards/tech-and-run-budgets.md → "A message reaches a
// working run"). Only the requester's own composer messages at the top level
// qualify; every other kind keeps draining as it always has. Seed-scoped
// throughout: other suites share this database.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient, t: { after: (fn: () => Promise<void>) => void }) => {
  const organization = await prisma.organization.create({ data: { name: `steering ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Nessie', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Finance', projectId: project.id } })
  const [person, other] = await Promise.all(['Ondrej', 'Jakub'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `steering-${name}-${randomUUID()}@example.com` } })))
  const channel = await prisma.channel.create({ data: {
    label: 'cfo', organizationId: organization.id, projectId: project.id, slug: `cfo-${randomUUID()}`,
    teamId: team.id, type: 'dm', visibility: 'private',
  } })
  const agent = await prisma.agent.create({ data: { name: 'CFO', organizationId: organization.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}`)
    await prisma.taskEvent.deleteMany({ where: { task: { organizationId: organization.id } } })
    await prisma.task.deleteMany({ where: { organizationId: organization.id } })
    await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: thread.id } })
    await prisma.agentCard.deleteMany({ where: { threadId: thread.id } })
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.message.deleteMany({ where: { threadId: thread.id } })
    await prisma.thread.delete({ where: { id: thread.id } })
    await prisma.channel.delete({ where: { id: channel.id } })
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.user.deleteMany({ where: { id: { in: [person!.id, other!.id] } } })
    await prisma.organization.delete({ where: { id: organization.id } })
  })
  return { agent, channel, organization, other: other!, person: person!, thread }
}

type Seeded = Awaited<ReturnType<typeof seed>>

const contextOf = (s: Seeded, userId: string, purpose?: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: { organizationId: parseOrganizationId(s.organization.id) },
  actionContext: { requestId: randomUUID(), ...(purpose ? { purpose } : {}) },
})

// A message the way the orchestrator meets it, pended behind the working run.
const pend = async (
  prisma: PrismaClient,
  s: Seeded,
  input: {
    authorship?: boolean
    content: string
    creditCap?: boolean
    purpose?: string
    rootMessageId?: string
    userId: string
  },
): Promise<string> => {
  const message = await prisma.message.create({ data: {
    content: input.content,
    metadata: input.authorship === false ? {} : { authorship: PERSON_MESSAGE_AUTHORSHIP },
    role: 'user',
    threadId: s.thread.id,
    userId: input.userId,
    ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}),
  } })
  assert.equal(await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
    agentId: s.agent.id,
    threadId: s.thread.id,
    pending: {
      actorContext: contextOf(s, input.userId, input.purpose),
      channelId: s.channel.id,
      interactive: true,
      messageId: message.id,
      ...(input.creditCap ? { creditBudgetIntent: { limitCredits: '1.5' } } : {}),
    },
  })), 'pended')
  return message.id
}

runDatabaseTest('only the requester\'s own composer messages at the top level are offered to the working run', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const working = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  const root = await prisma.message.create({ data: {
    content: 'Which invoices are missing?', role: 'user', threadId: s.thread.id, userId: s.person.id,
  } })

  const ordinary = await pend(prisma, s, { content: 'Skip step four, please.', userId: s.person.id })
  await pend(prisma, s, { content: 'Use the 2024 rates.', userId: s.other.id })
  await pend(prisma, s, { content: 'In the thread instead.', rootMessageId: root.id, userId: s.person.id })
  await pend(prisma, s, { authorship: false, content: 'Relayed by voice.', userId: s.person.id })
  await pend(prisma, s, { content: 'Reminder wake.', purpose: AGENT_REMINDER_PURPOSE, userId: s.person.id })
  await pend(prisma, s, { content: 'Capped follow-up.', creditCap: true, userId: s.person.id })
  const answer = await pend(prisma, s, { content: 'Option B', userId: s.person.id })
  const cardMessage = await prisma.message.create({ data: {
    agentId: s.agent.id, content: 'Which option?', role: 'assistant', threadId: s.thread.id,
  } })
  await prisma.agentCard.create({ data: {
    agentId: s.agent.id,
    channelId: s.channel.id,
    messageId: cardMessage.id,
    organizationId: s.organization.id,
    respondentUserIds: [],
    responseMessageId: answer,
    runId: working.id,
    spec: {},
    status: 'resolved',
    threadId: s.thread.id,
  } })

  const candidates = await findSteeringCandidates(prisma, {
    agentId: s.agent.id, requesterUserId: s.person.id, threadId: s.thread.id,
  })
  assert.deepEqual(candidates.map((candidate) => candidate.messageId), [ordinary])
  assert.equal(candidates[0]?.message.content, 'Skip step four, please.')
})

runDatabaseTest('a claim takes the rows, records them, and a redelivered decide job cannot pend them again', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const working = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  const task = await prisma.task.create({ data: {
    agentId: s.agent.id, organizationId: s.organization.id, runId: working.id, status: 'in_progress',
  } })

  const first = await pend(prisma, s, { content: 'Skip step four.', userId: s.person.id })
  const second = await pend(prisma, s, { content: 'And step six.', userId: s.person.id })
  const candidates = await findSteeringCandidates(prisma, {
    agentId: s.agent.id, requesterUserId: s.person.id, threadId: s.thread.id,
  })
  const claimed = await prisma.$transaction((tx) => claimSteeringMessages(tx, {
    agentId: s.agent.id,
    runId: working.id,
    seqs: candidates.map((candidate) => candidate.seq),
    taskId: task.id,
    threadId: s.thread.id,
  }))
  assert.deepEqual(claimed.map((row) => row.messageId), [first, second])
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: s.thread.id } }), 0)
  assert.deepEqual(await steeredMessageIdsOfRun(prisma, working.id), [first, second])

  // The decide job for `first` is delivered again while the run still works.
  const redelivered = await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
    agentId: s.agent.id,
    threadId: s.thread.id,
    pending: {
      actorContext: contextOf(s, s.person.id),
      channelId: s.channel.id,
      interactive: true,
      messageId: first,
    },
  }))
  assert.equal(redelivered, 'duplicate')
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: s.thread.id } }), 0)

  // A second claim of the same rows takes nothing, and the run's end drains
  // nothing it took.
  const again = await prisma.$transaction((tx) => claimSteeringMessages(tx, {
    agentId: s.agent.id,
    runId: working.id,
    seqs: candidates.map((candidate) => candidate.seq),
    taskId: task.id,
    threadId: s.thread.id,
  }))
  assert.deepEqual(again, [])
  await prisma.run.update({ where: { id: working.id }, data: { finishedAt: new Date(), status: 'completed' } })
  assert.equal(await drainPendingThreadMessages(prisma, { agentId: s.agent.id, threadId: s.thread.id }), null)
  assert.equal(await prisma.run.count({ where: { threadId: s.thread.id } }), 1)
})
