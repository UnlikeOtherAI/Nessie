import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { discardTriggerWakes, skipDiscardedWakes } from '../src/discarded-trigger-wakes.js'
import { seedAdmittedChat } from './chat-launch-fixture.js'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  AGENT_REMINDER_PURPOSE,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  PERSON_MESSAGE_AUTHORSHIP,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { claimThreadRunOrPend, drainPendingThreadMessages } from '../src/thread-serialization.js'
import {
  claimSteeringInputs,
  claimSteeringMessages,
  dropWaitingSteeringInputs,
  findSteeringCandidates,
  steeredMessageIdsOfRun,
  type SteeringCandidate,
} from '../src/thread-steering.js'

// Which waiting rows a working run may take mid-run, and what taking them
// leaves behind (docs/standards/tech-and-run-budgets.md → "A message reaches a
// working run"). Only the requester's own composer messages in the run's own
// exchange qualify, beside the run's own thought steers; every other kind keeps
// draining as it always has. Seed-scoped throughout: other suites share this
// database.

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
    // A run's thought steers go with it.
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
  tenant: { organizationId: parseOrganizationId(s.organization.id),
    teamId: parseTeamId(s.channel.teamId!), projectId: parseProjectId(s.channel.projectId!) },
  actionContext: { requestId: randomUUID(), ...(purpose ? { purpose } : {}) },
})

// A message the way the orchestrator meets it, pended behind the working run.
const pend = async (
  prisma: PrismaClient,
  s: Seeded,
  input: {
    authorship?: boolean
    content: string
    createdAt?: Date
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
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}),
  } })
  const { delivery } = await prisma.$transaction(tx => seedAdmittedChat(tx, {
    actorContext: contextOf(s, input.userId, input.purpose),
    agentId: s.agent.id, channelId: s.channel.id, threadId: s.thread.id, messageId: message.id }))
  assert.equal(await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
    agentId: s.agent.id,
    threadId: s.thread.id,
    pending: {
      ...delivery, actorContext: contextOf(s, input.userId, input.purpose),
      channelId: s.channel.id,
      interactive: true,
      messageId: message.id,
      ...(input.creditCap ? { creditBudgetIntent: { limitCredits: '1.5' } } : {}),
    },
  })), 'pended')
  return message.id
}

// What a person typed into a run's thought process (`POST /api/v1/agents/runs/:runId/steer`).
const thoughtSteer = async (
  prisma: PrismaClient,
  input: { content: string; createdAt?: Date; runId: string; userId: string },
): Promise<string> => (await prisma.runSteeringInput.create({ data: {
  content: input.content, id: randomUUID(), runId: input.runId, userId: input.userId,
  ...(input.createdAt ? { createdAt: input.createdAt } : {}),
} })).id

const idOf = (candidate: SteeringCandidate): string =>
  candidate.kind === 'chat' ? candidate.messageId : candidate.inputId

const slotOf = (s: Seeded, runId: string, exchangeRootMessageId: string | null = null) => ({
  agentId: s.agent.id, exchangeRootMessageId, requesterUserId: s.person.id, runId, threadId: s.thread.id,
})

runDatabaseTest('only the requester\'s own composer messages in the main chat are offered to a main-chat run', async (t) => {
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

  const candidates = await findSteeringCandidates(prisma, slotOf(s, working.id))
  assert.deepEqual(candidates.map(idOf), [ordinary])
  assert.equal(candidates[0]?.kind === 'chat' && candidates[0].message.content, 'Skip step four, please.')
})

runDatabaseTest('a run answering in a reply thread is offered its requester\'s replies in that thread and nothing else', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const working = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  const [exchange, elsewhere] = await Promise.all(['Kolik stojí licence?', 'A co faktura za březen?'].map((content) =>
    prisma.message.create({ data: { content, role: 'user', threadId: s.thread.id, userId: s.person.id } })))

  const reply = await pend(prisma, s, { content: 'jen pro tým v Brně, ne celou firmu', rootMessageId: exchange!.id, userId: s.person.id })
  const topLevel = await pend(prisma, s, { content: 'Also check the VAT.', userId: s.person.id })
  await pend(prisma, s, { content: 'Use the 2024 rates.', rootMessageId: exchange!.id, userId: s.other.id })
  await pend(prisma, s, { content: 'wrong thred lol', rootMessageId: elsewhere!.id, userId: s.person.id })

  const threaded = await findSteeringCandidates(prisma, slotOf(s, working.id, exchange!.id))
  assert.deepEqual(threaded.map(idOf), [reply], 'its own exchange only: not the main chat, another thread or another sender')
  // The same rows seen from a run answering in the main chat.
  assert.deepEqual((await findSteeringCandidates(prisma, slotOf(s, working.id))).map(idOf), [topLevel])
})

runDatabaseTest('chat and thought steers come in one arrival order, only the run\'s own and its requester\'s', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const [working, another] = await Promise.all([0, 1].map(() =>
    prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })))
  const at = (seconds: number): Date => new Date(Date.UTC(2026, 9, 12, 9, 0, seconds))

  const first = await thoughtSteer(prisma, { content: 'Nejdřív jen Q3.', createdAt: at(1), runId: working!.id, userId: s.person.id })
  const second = await pend(prisma, s, { content: 'Skip step four.', createdAt: at(2), userId: s.person.id })
  const third = await thoughtSteer(prisma, { content: 'nvm, do Q4 too', createdAt: at(3), runId: working!.id, userId: s.person.id })
  // Another person's input on this run, and the requester's on another run.
  await thoughtSteer(prisma, { content: 'Use the 2024 rates.', createdAt: at(4), runId: working!.id, userId: s.other.id })
  await thoughtSteer(prisma, { content: 'Wrong bubble.', createdAt: at(5), runId: another!.id, userId: s.person.id })
  // Already read, and already dropped.
  const read = await thoughtSteer(prisma, { content: 'Read already.', createdAt: at(6), runId: working!.id, userId: s.person.id })
  await prisma.runSteeringInput.update({ where: { id: read }, data: { takenAt: at(7) } })
  const dropped = await thoughtSteer(prisma, { content: 'Too late.', createdAt: at(8), runId: working!.id, userId: s.person.id })
  await prisma.runSteeringInput.update({ where: { id: dropped }, data: { droppedAt: at(9), dropReason: 'finished' } })

  const candidates = await findSteeringCandidates(prisma, slotOf(s, working!.id))
  assert.deepEqual(candidates.map(idOf), [first, second, third])
  assert.deepEqual(candidates.map((candidate) => candidate.kind), ['thought', 'chat', 'thought'])
  assert.equal(candidates[0]?.kind === 'thought' && candidates[0].content, 'Nejdřív jen Q3.')
})

runDatabaseTest('a thought steer is taken once, and the end of the run never marks a taken one', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const working = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  const taken = await thoughtSteer(prisma, { content: 'Skip step four.', runId: working.id, userId: s.person.id })
  const waiting = await thoughtSteer(prisma, { content: 'A tu vrtačku taky.', runId: working.id, userId: s.person.id })

  assert.deepEqual(await prisma.$transaction((tx) =>
    claimSteeringInputs(tx, { inputIds: [taken], runId: working.id })), [taken])
  assert.deepEqual(await prisma.$transaction((tx) =>
    claimSteeringInputs(tx, { inputIds: [taken], runId: working.id })), [],
    'a second executor or boundary takes nothing')
  // Another run's id is not this run's to take.
  const other = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  assert.deepEqual(await prisma.$transaction((tx) =>
    claimSteeringInputs(tx, { inputIds: [waiting], runId: other.id })), [])

  assert.equal(await dropWaitingSteeringInputs(prisma, { reason: 'paused', runId: working.id }), 1)
  const rows = await prisma.runSteeringInput.findMany({ where: { runId: working.id }, orderBy: { createdAt: 'asc' } })
  const byId = new Map(rows.map((row) => [row.id, row]))
  assert.ok(byId.get(taken)?.takenAt)
  assert.equal(byId.get(taken)?.droppedAt, null, 'a steer read at the last boundary keeps its outcome')
  assert.ok(byId.get(waiting)?.droppedAt)
  assert.equal(byId.get(waiting)?.dropReason, 'paused')
  // Marked once: a second cleanup changes nothing, and a dropped steer cannot be taken.
  assert.equal(await dropWaitingSteeringInputs(prisma, { reason: 'finished', runId: working.id }), 0)
  assert.deepEqual(await prisma.$transaction((tx) =>
    claimSteeringInputs(tx, { inputIds: [waiting], runId: working.id })), [])
  assert.equal((await prisma.runSteeringInput.findUniqueOrThrow({ where: { id: waiting } })).dropReason, 'paused')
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
  const seqs = (await findSteeringCandidates(prisma, slotOf(s, working.id)))
    .flatMap((candidate) => candidate.kind === 'chat' ? [candidate.seq] : [])
  const claimed = await prisma.$transaction((tx) => claimSteeringMessages(tx, {
    ...slotOf(s, working.id), seqs, taskId: task.id,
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
    ...slotOf(s, working.id), seqs, taskId: task.id,
  }))
  assert.deepEqual(again, [])
  await prisma.run.update({ where: { id: working.id }, data: { finishedAt: new Date(), status: 'completed' } })
  assert.equal(await drainPendingThreadMessages(prisma, { agentId: s.agent.id, threadId: s.thread.id }), null)
  assert.equal(await prisma.run.count({ where: { threadId: s.thread.id } }), 1)
})

runDatabaseTest('chat steering rechecks the saved human at claim and records only the permitted input', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const working = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  const task = await prisma.task.create({ data: {
    agentId: s.agent.id, organizationId: s.organization.id, runId: working.id, status: 'in_progress',
  } })
  const allowed = await pend(prisma, s, { content: 'Allowed steer.', userId: s.person.id })
  const denied = await pend(prisma, s, { content: 'Steer submitted before identity binding.', userId: s.person.id })
  const slot = slotOf(s, working.id)
  const offered = await findSteeringCandidates(prisma, slot)
  assert.deepEqual(offered.map(idOf), [allowed, denied])

  const subject = randomUUID()
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const permitted = await prisma.runThreadPendingMessage.findFirstOrThrow({
    where: { threadId: s.thread.id, messageId: allowed }, include: { triggerDelivery: true },
  })
  assert.ok(permitted.triggerDelivery)
  const original = contextOf(s, s.person.id)
  await prisma.$transaction([
    prisma.organization.update({ where: { id: s.organization.id }, data: { externalOrgId: organizationId } }),
    prisma.team.update({ where: { id: s.channel.teamId }, data: {
      externalOrgId: organizationId, externalTeamId: teamId,
    } }),
    prisma.user.update({ where: { id: s.person.id }, data: { uoaSub: subject } }),
    prisma.runThreadPendingMessage.update({ where: { seq: permitted.seq }, data: {
      actorContext: { ...original, actionContext: { ...original.actionContext, uoaIdentity: {
        subject, organizationId, teamId, tokenVersion: 1, assuranceCredentialId: randomUUID(),
      } } },
    } }),
    prisma.agentTriggerDelivery.update({ where: { id: permitted.triggerDelivery.id },
      data: { payload: { ...(permitted.triggerDelivery.payload as Prisma.JsonObject), uoaSubject: subject } } }),
  ])

  const mode = process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE
  try {
    process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE = 'compare'
    assert.deepEqual((await findSteeringCandidates(prisma, slot)).map(idOf), [allowed])
    const seqs = offered.flatMap((candidate) => candidate.kind === 'chat' ? [candidate.seq] : [])
    const claimed = await prisma.$transaction(tx => claimSteeringMessages(tx, { ...slot, seqs, taskId: task.id }))
    assert.deepEqual(claimed.map((row) => row.messageId), [allowed])
  } finally {
    if (mode === undefined) delete process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE
    else process.env.NESSIE_INDEPENDENT_RUN_ADMISSION_MODE = mode
  }
  assert.deepEqual(await steeredMessageIdsOfRun(prisma, working.id), [allowed])
  const remaining = await prisma.runThreadPendingMessage.findMany({ where: { threadId: s.thread.id } })
  assert.deepEqual(remaining.map((row) => row.messageId), [denied])
  const run = await prisma.run.findUniqueOrThrow({ where: { id: working.id } })
  assert.deepEqual(run.drainedTriggerDeliveryIds, [permitted.triggerDelivery.id])
})

// docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "One reply, one
// ticket": two tickets' cards in one project conversation are two exchanges.
runDatabaseTest('waiting replies under different cards drain into one run each, in arrival order', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const working = await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'running' } })
  const [loginCard, invoiceCard] = await Promise.all(['Started work on "Fix login"', 'Started work on "Invoices"']
    .map((content) => prisma.message.create({ data: {
      agentId: s.agent.id, content, role: 'assistant', threadId: s.thread.id,
    } })))
  const at = (second: number) => new Date(Date.UTC(2026, 11, 17, 9, 0, second))
  const login = await pend(prisma, s, { content: 'ano, použij SSO', createdAt: at(1), rootMessageId: loginCard!.id,
    userId: s.person.id })
  const loginAgain = await pend(prisma, s, { content: 'and keep the old redirect', createdAt: at(2),
    rootMessageId: loginCard!.id, userId: s.person.id })
  const invoices = await pend(prisma, s, { content: 'yh skip march', createdAt: at(3), rootMessageId: invoiceCard!.id,
    userId: s.person.id })
  const loginLate = await pend(prisma, s, { content: 'thx', createdAt: at(4), rootMessageId: loginCard!.id,
    userId: s.person.id })

  // Neither card's run is offered the other card's reply as a steer.
  assert.deepEqual((await findSteeringCandidates(prisma, slotOf(s, working.id, loginCard!.id))).map(idOf),
    [login, loginAgain, loginLate])
  assert.deepEqual((await findSteeringCandidates(prisma, slotOf(s, working.id, invoiceCard!.id))).map(idOf), [invoices])

  const finish = (runId: string) => prisma.run.update({ where: { id: runId },
    data: { finishedAt: new Date(), status: 'completed' } })
  const drained: string[] = []
  await finish(working.id)
  for (;;) {
    const runId = await drainPendingThreadMessages(prisma, { agentId: s.agent.id, threadId: s.thread.id })
    if (!runId) break
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { triggerMessageId: true } })
    drained.push(run.triggerMessageId!)
    await finish(runId)
  }
  // The first two replies under the login card are one exchange; the invoice
  // reply and the later login reply each wait for their own run.
  assert.deepEqual(drained, [loginAgain, invoices, loginLate])
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: s.thread.id } }), 0)
})

runDatabaseTest('discarding queued trigger work never settles a person’s chat receipt', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const slot = { agentId: s.agent.id, threadId: s.thread.id }
  await prisma.run.create({ data: { ...slot, status: 'running' } })
  const messageId = await pend(prisma, s, { content: 'Keep my place.', userId: s.person.id })
  const marker = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { ...slot, messageId } })
  const { triggerId, triggerDeliveryId } = marker
  assert.ok(triggerId && triggerDeliveryId)
  await prisma.$transaction(async tx => {
    await discardTriggerWakes(tx, triggerId)
    await skipDiscardedWakes(tx, { deliveryIds: [triggerDeliveryId], runIds: [] })
  })
  const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: triggerDeliveryId } })
  assert.equal(receipt.source, 'explicit_human_start')
  assert.equal(receipt.status, 'delivered')
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { seq: marker.seq } }), 1)
})
