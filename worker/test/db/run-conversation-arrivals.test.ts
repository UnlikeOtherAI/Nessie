import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { AgentCardMessageMetadataSchema, NESSIE_SUPPORT_REPORT_TOOL, readPostedByRunId } from '@nessie/schemas'
import { resetUoaFeatureFlagCache } from '@nessie/team-admin'
import { DEV_SECTION_SCOPE } from '@nessie/runtime'

import { CONVERSATION_UPDATE_INSTRUCTION } from '../../src/run/execute/run-arrivals.js'
import { threadLabelOf } from '../../src/run/execute/thread-token.js'
import {
  catalogTurn,
  killedAtTheCheckpoint,
  startOneOnOneHarness,
  type OneOnOneHarness,
  type OneOnOneRoom,
} from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

// While a run works, its conversation keeps arriving
// (docs/standards/tech-and-run-budgets.md → "A message reaches a working run";
// the plan's journey 9). Fin answers a question in a shared room; Bob replies
// four messages up, in the thread under Anna's message, with the figure Fin was
// about to look for. At Fin's next step Bob's reply is in its context with its
// thread's label, Fin's answer still lands where it was going, and Fin does not
// answer Bob. Through the real run executor; only inference is the mock
// provider, and every request it receives is recorded.

process.env['NESSIE_RUN_DRAIN_GRACE_MS'] = '1'

let harness: OneOnOneHarness | null = null
const useHarness = async (): Promise<OneOnOneHarness> => {
  harness ??= await startOneOnOneHarness()
  return harness
}

const BOB = 'Faktura za březen: 12 400 Kč, už jsem ji dohledal.'

const messageChunks = (prisma: PrismaClient, runId: string) =>
  prisma.runThinkingChunk.findMany({ where: { kind: 'message', runId }, orderBy: { id: 'asc' } })

const working = (prisma: PrismaClient, room: OneOnOneRoom, messageId: string) =>
  prisma.messageReaction.count({ where: { agentId: room.agentId, emoji: '👀', messageId } })

const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

runDatabaseTest('the working run skips its stamped user-role post and reads another run of the same agent', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Projdeme náklady za březen?')
  const own = 'moje odeslana zprava jako zadavajici clovek'
  const other = 'Ověřil jsem fakturu, je to 12 400 Kč.'
  let otherId = ''
  // The mock indexes by assistant turns in the transcript: the context post
  // occupies position 1, so the run's next inference receives position 2.
  h.script([catalogTurn('Procházím náklady.', 'own-post-catalog'),
    { text: 'Reserved for the arrived assistant context.' }, { text: 'Náklady jsou ověřené.' }],
    async (_body, index) => {
      if (index !== 0) return
      await h.prisma.message.create({ data: {
        content: own, metadata: { postedByRunId: started.runId }, role: 'user',
        threadId: room.threadId, userId: room.people[0],
      } })
      const posted = await h.prisma.message.create({ data: {
        agentId: room.agentId, content: other, metadata: { postedByRunId: randomUUID() }, role: 'assistant',
        threadId: room.threadId,
      } })
      otherId = posted.id
    })
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  assert.equal(h.requests.length, 2)
  assert.ok(!h.requests[1]!.includes(own), 'a user-role post of this run is not read back')
  assert.equal(occurrences(h.requests[1]!, other), 1, 'another run\'s same-agent post is context')
  assert.deepEqual((await messageChunks(h.prisma, started.runId)).map((chunk) => chunk.messageId), [otherId])
  await h.deliver(started.runId)
})

runDatabaseTest('a reply in another thread reaches the working run as labelled context it does not answer', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t, 2)
  // The colleague asked earlier, in a thread of their own; the requester's
  // run answers in the thread under its trigger, as a shared room's does.
  const [, bob] = room.people as [string, string]
  const earlier = await h.post(room, { content: 'Kolik nás stála faktura za březen?', userId: bob })
  const started = await h.startRun(room, 'Sepiš mi náklady za první čtvrtletí.', { replyPlacement: 'thread' })
  let bobReply = ''
  h.script(
    [catalogTurn('Procházím náklady.', 'arrivals-catalog'), { text: 'Q1: 48 900 Kč, březen 12 400 Kč.' }],
    async (_body, index) => {
      if (index === 0) bobReply = await h.post(room, { content: BOB, rootMessageId: earlier, userId: bob })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  assert.equal(run.replyRootMessageId, started.messageId, 'where the run answers is untouched')
  assert.equal(h.requests.length, 2)
  assert.ok(!h.requests[0]!.includes(BOB), 'the run began before Bob wrote')
  const next = h.requests[1]!
  const reply = await h.prisma.message.findUniqueOrThrow({ where: { id: bobReply },
    select: { id: true, rootMessageId: true, createdAt: true } })
  const label = `${threadLabelOf(reply)} ${BOB}`
  assert.equal(occurrences(next, label), 1, 'Bob\'s reply, labelled with its thread, once')
  assert.ok(next.indexOf(CONVERSATION_UPDATE_INSTRUCTION.slice(0, 40)) < next.indexOf(label), 'framed before it')
  assert.ok(next.indexOf('Sepiš mi náklady') < next.indexOf(label), 'after the turns the run already had')

  // Read, not answered: no working marker, one answer in the run's own thread.
  assert.equal(await working(h.prisma, room, bobReply), 0)
  const answers = await h.prisma.message.findMany({ where: { role: 'assistant', threadId: room.threadId } })
  assert.deepEqual(answers.map((answer) => [answer.content, answer.rootMessageId]),
    [['Q1: 48 900 Kč, březen 12 400 Kč.', started.messageId]])
  // The thought process shows where it was read, by pointer.
  assert.deepEqual((await messageChunks(h.prisma, started.runId)).map((chunk) => [chunk.content, chunk.messageId]),
    [[BOB, bobReply]])
  await h.deliver(started.runId)
})

runDatabaseTest('a rolled-back arrival is read once after a worker drains during its next inference', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t, 2)
  const [, bob] = room.people as [string, string]
  const earlier = await h.post(room, { content: 'kolik stala faktura za brezen??', userId: bob })
  const started = await h.startRun(room, 'Reconcile the bank feed against the bills.')
  let bobReply = ''
  const abort = new AbortController()
  let releaseOldInference!: () => void
  const oldInferenceHeld = new Promise<void>(resolve => { releaseOldInference = resolve })
  h.script(
    [
      catalogTurn('Opening the bank feed.', 'arrivals-crash-first'),
      catalogTurn('Matching the bills.', 'arrivals-crash-second', { cursor: 0 }),
      { text: 'Reconciled.' },
    ],
    async (_body, index) => {
      if (index === 0) bobReply = await h.post(room, { content: BOB, rootMessageId: earlier, userId: bob })
      if (index === 1) {
        // The old request is recorded before handover. Hold its answer so the
        // successor resumes the real iteration-2/one-result crash state.
        abort.abort()
        await oldInferenceHeld
      }
    },
  )

  try {
    await assert.rejects(
      () => h.executeRunJob(
        { ...h.pipeline.deps, prisma: killedAtTheCheckpoint(h.pipeline.prisma, () => undefined) },
        started.payload,
        { attempt: 1, maxAttempts: 3 },
        { signal: abort.signal },
      ),
      (error: unknown) => error instanceof h.RunDrainedError,
    )
  } finally {
    releaseOldInference()
  }
  assert.deepEqual(await messageChunks(h.prisma, started.runId), [], 'no chunk outlives the rolled-back append')
  const crashState = await h.loadCrashCheckpoint(started.runId)
  assert.ok(crashState && !JSON.stringify(crashState.messages).includes(BOB))
  assert.ok(!crashState.conversationWatermark?.read.some(row => row.id === bobReply),
    'a rolled-back arrival is not marked read in the checkpoint')
  assert.equal(crashState.iterations, 2)
  assert.equal(Object.keys(crashState.toolResults).length, 1)
  assert.equal(h.requests.length, 2, 'the prior worker request is observed before counting successor requests')

  const before = h.requests.length
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 2, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).status, 'completed')
  const successor = h.requests.slice(before)
  assert.ok(successor.length >= 2)
  for (const request of successor) assert.equal(occurrences(request, BOB), 1, 'appended once, and kept')
  assert.equal((await messageChunks(h.prisma, started.runId)).length, 1)
  await h.deliver(started.runId)
})

runDatabaseTest('a worker killed while appending reads the arrival once, after the successor resumes', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t, 2)
  const [, bob] = room.people as [string, string]
  const earlier = await h.post(room, { content: 'kolik stala faktura za brezen??', userId: bob })
  const started = await h.startRun(room, 'Reconcile the bank feed against the bills.')
  h.script(
    [
      catalogTurn('Opening the bank feed.', 'arrivals-crash-first'),
      catalogTurn('Matching the bills.', 'arrivals-crash-second', { cursor: 0 }),
      { text: 'Reconciled.' },
    ],
    async (_body, index) => {
      if (index === 0) await h.post(room, { content: BOB, rootMessageId: earlier, userId: bob })
    },
  )

  const abort = new AbortController()
  await assert.rejects(
    () => h.executeRunJob(
      { ...h.pipeline.deps, prisma: killedAtTheCheckpoint(h.pipeline.prisma, () => abort.abort()) },
      started.payload,
      { attempt: 1, maxAttempts: 3 },
      { signal: abort.signal },
    ),
    (error: unknown) => error instanceof h.RunDrainedError,
  )
  assert.deepEqual(await messageChunks(h.prisma, started.runId), [], 'no chunk outlives the rolled-back append')
  const crashState = await h.loadCrashCheckpoint(started.runId)
  assert.ok(crashState && !JSON.stringify(crashState.messages).includes(BOB))
  assert.equal(crashState.iterations, 1, 'drain keeps the settled iteration before the rolled-back arrival')
  assert.equal(h.requests.length, 1, 'the draining attempt never starts a second inference')

  const before = h.requests.length
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 2, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).status, 'completed')
  const successor = h.requests.slice(before)
  assert.ok(successor.length >= 2)
  for (const request of successor) assert.equal(occurrences(request, BOB), 1, 'appended once, and kept')
  assert.equal((await messageChunks(h.prisma, started.runId)).length, 1)
  await h.deliver(started.runId)
})

runDatabaseTest('an arrival the run may not read is the placeholder, with no thought-log row', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const payroll = await h.prisma.channel.create({
    data: {
      label: 'payroll',
      organizationId: room.organizationId,
      projectId: room.projectId,
      slug: `payroll-${room.threadId}`,
      teamId: room.teamId,
      type: 'standard',
      visibility: 'private',
    },
  })
  const started = await h.startRun(room, 'Shrň mi výdaje.')
  const SECRET = 'Mzdy za Q3: 1,2 mil.'
  h.script(
    [catalogTurn('Reading.', 'arrivals-withheld'), { text: 'Shrnuto.' }],
    async (_body, index) => {
      if (index !== 0) return
      const derived = await h.prisma.message.create({
        data: { content: SECRET, role: 'user', threadId: room.threadId, userId: room.people[0]! },
      })
      await h.prisma.messageBasisScope.create({
        data: { messageId: derived.id, organizationId: room.organizationId, scopeId: payroll.id, scopeType: 'channel' },
      })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  assert.ok(h.requests.every((request) => !request.includes(SECRET)), 'its words never reach the model')
  assert.ok(h.requests[1]!.includes(CONVERSATION_UPDATE_INSTRUCTION.slice(0, 40)), 'yet the run knows something came')
  assert.deepEqual(await messageChunks(h.prisma, started.runId), [])
  const [answer] = await h.prisma.message.findMany({
    where: { role: 'assistant', threadId: room.threadId }, include: { basisScopes: true },
  })
  assert.deepEqual(answer?.basisScopes, [], 'and nothing it could not read restricts the reply')
  await h.deliver(started.runId)
})

runDatabaseTest('a card the run posts is its own: its next step does not read the card back', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  // A Nessie Support offer is the card a run posts and then keeps talking
  // after; the report tool is loaded from the start while the install answers
  // reports (no UOA App here, so the flag reads as on).
  const previous = { app: process.env.UOA_APP_IDENTIFIER, team: process.env.NESSIE_SUPPORT_TEAM_ID }
  process.env.NESSIE_SUPPORT_TEAM_ID = randomUUID()
  delete process.env.UOA_APP_IDENTIFIER
  resetUoaFeatureFlagCache()
  t.after(() => {
    if (previous.team === undefined) delete process.env.NESSIE_SUPPORT_TEAM_ID
    else process.env.NESSIE_SUPPORT_TEAM_ID = previous.team
    if (previous.app !== undefined) process.env.UOA_APP_IDENTIFIER = previous.app
    resetUoaFeatureFlagCache()
  })
  const started = await h.startRun(room, 'Uložená faktura mi zase zmizela, už podruhé.')
  // The mock indexes by assistant turns: a card read back as an arrival would
  // be a second one, and the run would ask for a turn that is not scripted.
  h.script([
    { text: '', toolCalls: [{ arguments: { report: 'A saved invoice disappeared twice.' },
      toolCallId: 'own-card-offer', toolName: NESSIE_SUPPORT_REPORT_TOOL }] },
    { text: 'Fakturu jsem obnovil z verze z dnešního rána.' },
  ])
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  assert.equal(h.requests.length, 2)
  assert.ok(!h.requests[1]!.includes(CONVERSATION_UPDATE_INSTRUCTION.slice(0, 40)), 'nothing arrived')
  const card = await h.prisma.agentCard.findFirstOrThrow({ where: { runId: started.runId },
    include: { message: { select: { metadata: true } } } })
  assert.equal(readPostedByRunId(card.message.metadata), started.runId, 'the card message names its run')
  assert.equal(AgentCardMessageMetadataSchema.parse(card.message.metadata).agentCard.cardId, card.id)
  assert.deepEqual(await messageChunks(h.prisma, started.runId), [])
  await h.deliver(started.runId)
})

for (const sameThread of [false, true]) {
  const label = sameThread ? 'keeps the restriction in the original thread' : 'can update a separate ticket'
  runDatabaseTest(`a project writer with Dev history ${label}`, async (t) => {
    const h = await useHarness()
    const room = await h.seedRoom(t, 2)
    const { channelId, projectId, organizationId, agentId, threadId, teamId } = room
    const userId = room.people[0]!
    await h.prisma.channel.update({ where: { id: channelId }, data: { type: 'standard', visibility: 'public' } })
    await h.prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: { ticket_update: true } } })
    const ticket = await h.prisma.task.create({ data: {
      organizationId, projectId, createdByUserId: userId, title: 'Quotation editor', detail: 'Original brief',
    } })
    const root = await h.post(room, { content: 'Check the build.' })
    const restricted = 'Private build result for a different conversation.'
    const answer = await h.prisma.message.create({ data: {
      agentId, threadId, role: 'assistant', content: restricted, rootMessageId: root,
    } })
    await h.prisma.messageBasisScope.createMany({ data: [
      { scopeType: 'channel', scopeId: channelId }, { scopeType: 'user', scopeId: userId },
      { scopeType: DEV_SECTION_SCOPE, scopeId: teamId },
    ].map(scope => ({ ...scope, messageId: answer.id, organizationId })) })
    const detail = 'The editor uses the totals returned by the pricing API.'
    const started = await h.startRun(room, `Record this ticket brief. ${detail}`, {
      replyPlacement: 'thread', ...(sameThread ? { rootMessageId: root } : {}),
    })
    // The provider counts any stored assistant answer, including a placeholder,
    // when choosing the next turn. Both paths load the write before attempting it.
    h.script([
      catalogTurn('Checking tools.', 'project-list'),
      catalogTurn('Loading ticket tools.', 'project-load', { action: 'load', operationIds: ['ticket_update'] }),
      { text: 'Updating the brief.', toolCalls: [{ arguments: { ticketId: ticket.id, detail },
        toolCallId: 'project-edit', toolName: 'ticket_update' }] },
      { text: 'Finished checking the brief.' },
    ])
    await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
    assert.equal(h.requests.some(body => body.includes(restricted)), sameThread)
    assert.equal(await h.prisma.runBasisScope.count({ where: {
      runId: started.runId, scopeType: DEV_SECTION_SCOPE, scopeId: teamId,
    } }), Number(sameThread))
    const edit = await h.prisma.toolCall.findFirstOrThrow({
      where: { runId: started.runId, toolName: 'ticket_update' },
    })
    assert.equal(edit.success, !sameThread)
    const updated = await h.prisma.task.findUniqueOrThrow({ where: { id: ticket.id } })
    assert.equal(updated.detail, sameThread ? 'Original brief' : detail)
    await h.deliver(started.runId)
  })
}

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.close()
  harness = null
})
