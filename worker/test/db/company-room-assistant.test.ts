import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { MockScenario } from '@nessie/mock-llm'
import { OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { addPersonalAssistantPresence } from '@nessie/team-admin'
import { Prisma } from '@prisma/client'
import { ensurePersonalAssistantAgent } from '../../../api/src/services/personal-assistant.js'
import { seedConsumedChatIngress } from '../../../packages/db/test/chat-launch-fixture.js'
import { runDecideJob } from './connected-app-fixture.js'
import { seedProjectOperatorWorld } from './project-operator-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// A company keeps its members in UnlikeOtherAI, so nobody in this room has a
// local membership row. The whole path runs: the placement, the message, the
// decision, and the run up to its posted reply.
runDatabaseTest('an assistant in a company\'s room answers its owner and a colleague', async (t) => {
  const loopback = Symbol.for('nessie.test.loopbackOnly')
  // Lets the scripted model through the sign-in double, which stands in for every other host.
  Reflect.set(globalThis, loopback, true)
  t.after(() => { Reflect.deleteProperty(globalThis, loopback) })
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.', latencyMs: 0 }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: () => scenario })
  t.after(() => server.close())
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const world = await seedProjectOperatorWorld(prisma)
  let authority: Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>> | undefined
  t.after(async () => {
    await authority?.cleanup()
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${world.organizationId}`)
    await prisma.tokenLedgerEvent.deleteMany({ where: { organizationId: world.organizationId } })
    await world.cleanup()
    await pipeline.stop()
  })
  const { organizationId, teamId, projectId, engId: channelId, outsiderId: ownerId, memberId: colleagueId } = world

  const externalOrganizationId = `room-org-${randomUUID()}`
  const externalTeamId = `room-team-${randomUUID()}`
  const guestInviteId = `invite-${randomUUID()}`
  await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId: externalOrganizationId } })
  await prisma.team.update({ where: { id: teamId }, data: { externalOrgId: externalOrganizationId, externalTeamId } })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.organizationMember.deleteMany({ where: { organizationId } })
  // The assistant's owner is a guest of the project: the person with the least standing it must work for.
  await prisma.projectMember.create({ data: { projectId, userId: ownerId, role: 'member' } })
  await prisma.guestSetup.create({ data: { teamId, userId: ownerId, standingId: guestInviteId } })
  await prisma.channelMember.createMany({ data: [ownerId, colleagueId].map(userId => ({ channelId, userId })) })
  const users: Array<{ id: string; uoaSub: string | null; guestInviteId?: string }> = []
  for (const id of [ownerId, colleagueId]) {
    const user = await prisma.user.update({ where: { id },
      data: { uoaSub: `room-assistant-${id}`, email: null, displayName: null }, select: { id: true, uoaSub: true } })
    users.push(id === ownerId ? { ...user, guestInviteId } : user)
  }
  const signIn = authority = await createUoaWorkerAuthorityFixture(prisma, {
    organizationId, teamId, externalOrganizationId, externalTeamId, teamName: 'Studio', users,
  })
  const signedIn = (userId: string) => signIn.prepare({
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: randomUUID(), teamId, uoaIdentity: signIn.identity(userId) },
    tenant: { organizationId, projectId, teamId },
  } as Parameters<typeof signIn.prepare>[0])
  const deps = { ...pipeline.deps, humanAuthorityAdmission: signIn.admission, uoaAssuranceResolver: signIn.resolver }

  const assistantId = await ensurePersonalAssistantAgent(prisma, organizationId)
  const placed = await addPersonalAssistantPresence(prisma, { channelId, organizationId, teamId, userId: ownerId },
    { actor: await signedIn(ownerId), admission: signIn.admission })
  assert.equal(placed.kind, 'created')
  const { id: presenceBindingId } = await prisma.agentBinding.findFirstOrThrow({
    where: { agentId: assistantId, channelId, principalUserId: ownerId }, select: { id: true } })

  const candidate = { id: assistantId, name: 'Personal Assistant', role: 'assistant', systemPrompt: null,
    principalUserId: ownerId, presenceBindingId }
  const thread = await prisma.thread.create({ data: { channelId } })
  const ask = async (userId: string, content: string, beforePickup?: () => Promise<unknown>,
    rootMessageId?: string | null) => {
    const reply = `Hotovo, ${randomUUID()}`
    scenario = parseScenario({ name: 'room-assistant',
      turns: Array.from({ length: 6 }, () => ({ text: reply, latencyMs: 0 })) })
    const actorContext = await signedIn(userId)
    const message = await prisma.message.create({ data: {
      content, role: 'user', threadId: thread.id, userId, rootMessageId: rootMessageId ?? null,
    } })
    const decide = OrchestrateDecideJobPayloadSchema.parse({ actorContext, channelId, content,
      messageId: message.id, role: 'user', threadId: thread.id, channelAgents: [candidate],
      agentMentions: [{ type: 'agent', agentId: assistantId, principalUserId: ownerId }] })
    const ingress = await seedConsumedChatIngress(prisma, { actorContext, agentId: assistantId, channelId,
      messageId: message.id, threadId: thread.id, principalUserId: ownerId })
    await prisma.queueJob.update({ where: { id: ingress.id },
      data: { payload: JSON.parse(JSON.stringify(decide)) as Prisma.InputJsonObject } })
    await runDecideJob(prisma, decide, { humanAuthorityAdmission: signIn.admission })
    const run = await prisma.run.findFirst({ where: { triggerMessageId: message.id, agentId: assistantId } })
    assert.ok(run, `${content}: nobody was asked to answer`)
    assert.equal(run.principalUserId, ownerId)
    const queued = await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } } })
    await beforePickup?.()
    await executeRunJob(deps, RunExecuteJobPayloadSchema.parse(queued.payload), { attempt: 1, maxAttempts: 3 })
    const { status } = await prisma.run.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } })
    // In a room an assistant posts as its owner, marked with the assistant that wrote it.
    const replies = await prisma.message.findMany({ where: { threadId: thread.id, content: reply,
      metadata: { path: ['delegatedByAgentId'], equals: assistantId } }, select: { onBehalfOfUserId: true } })
    return { runId: run.id, answer: { status, replies } }
  }
  const answered = { status: 'completed', replies: [{ onBehalfOfUserId: ownerId }] }

  assert.deepEqual((await ask(ownerId, 'hele co je dneska potreba dodelat?')).answer, answered)
  const first = await ask(colleagueId, 'can u check whats left for today pls')
  assert.deepEqual(first.answer, answered)

  // A claim adds an earlier delivery to the presence proof. The first attempt
  // must already be able to read the room and speak for the same owner.
  const { persistRunCheckpoint } = await import('../../src/run/execute/checkpoint.js')
  const prior = await prisma.run.findUniqueOrThrow({ where: { id: first.runId } })
  const task = await prisma.task.findFirstOrThrow({ where: { runId: prior.id } })
  await persistRunCheckpoint(prisma, {
    agentId: assistantId, basis: [], disclosureSources: [], generation: 1, investigation: {},
    note: 'One item left on the list.', organizationId, reason: 'token_limit',
    rootMessageId: prior.replyRootMessageId, runId: prior.id, sources: [], taskId: task.id, threadId: thread.id,
  })
  const next = await ask(colleagueId, 'ok and that last item?', undefined, prior.replyRootMessageId)
  assert.deepEqual(next.answer, answered)
  const claim = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: prior.id } })
  assert.equal(claim.consumedByRunId, next.runId)

  // Leaving the room withdraws the assistant, even from a question already waiting.
  const { answer: left } = await ask(ownerId, 'a co zitra?', () =>
    prisma.channelMember.deleteMany({ where: { channelId, userId: ownerId } }))
  assert.deepEqual(left, { status: 'cancelled', replies: [] })
})
