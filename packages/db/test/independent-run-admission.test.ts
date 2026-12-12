import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { assertRunAdmission, IndependentRunAdmissionError, recordRunAdmission, runTriggerContributorsAreCurrent } from '../src/independent-run-admission.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { drainPendingThreadMessages } from '../src/thread-serialization.js'
import { seedAdmittedChat, seedConsumedChatIngress } from './chat-launch-fixture.js'
import { admitConversationMessage } from '../src/conversation-message-admission.js'
import { seedLiveness } from './run-liveness-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const verifyBoundStart = async (t: TestContext, hosted: boolean) => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  const user = await db.user.create({ data: { displayName: 'Sender', email: `${randomUUID()}@example.test` } })
  const { agentId, threadId, organizationId } = seed
  const { channel } = await db.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const teamId = channel.teamId
  const subject = hosted ? randomUUID() : user.id
  if (hosted) {
    const externalOrgId = randomUUID()
    await db.organization.update({ where: { id: organizationId }, data: { externalOrgId } })
    await db.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId: randomUUID() } })
    await db.user.update({ where: { id: user.id }, data: { uoaSub: subject } })
  }
  assert.ok(channel.projectId)
  const projectId = channel.projectId
  t.after(async () => {
    await db.project.update({ where: { id: projectId }, data: { teamId: null } })
    await seed.cleanup()
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  })
  const hidden = await db.team.create({ data: {
    name: 'System home', projectId, systemManaged: true,
  } })
  await db.project.update({ where: { id: projectId }, data: { channelRoot: true, teamId } })
  await db.channel.update({ where: { id: channel.id }, data: {
    teamId: hidden.id, systemChannelType: 'system_agent',
  } })
  const createReceipt = async (payload: Prisma.InputJsonObject) => {
    const trigger = await db.agentTrigger.create({
      data: { agentId, type: 'manual', enabled: false, status: 'paused' },
    })
    return db.agentTriggerDelivery.create({ data: {
      triggerId: trigger.id, source: 'explicit_human_start', status: 'delivered',
      payload: {
        actorId: user.id, organizationId, teamId, channelId: channel.id,
        ...(hosted ? { uoaSubject: subject } : {}), ...payload,
      },
    } })
  }
  const createKickoff = (extra: { clientMessageId?: string; metadata?: Prisma.InputJsonObject } = {}) =>
    db.message.create({ data: { threadId, role: 'system', content: 'Start work', ...extra } })
  const todoId = randomUUID()
  const todo = await createKickoff({ metadata: { todoKickoff: { todoId } } })
  const other = await createKickoff({ metadata: { todoKickoff: { todoId } } })
  const todoReceipt = await createReceipt({ kind: 'todo_run_now', subjectId: todoId, messageId: todo.id })
  const todoRun = await db.run.create({ data: {
    agentId, threadId, triggerMessageId: other.id, triggerDeliveryId: todoReceipt.id,
  } })
  const owner = { actor: { actorType: 'user', actorId: user.id } }
  const todoCandidate = { runId: todoRun.id, agentId, threadId, actorContext: owner }
  await assert.rejects(assertRunAdmission(db, todoCandidate), IndependentRunAdmissionError)
  await db.run.update({ where: { id: todoRun.id }, data: { triggerMessageId: todo.id } })
  await assertRunAdmission(db, todoCandidate)

  const destination = await db.channel.create({ data: {
    label: 'Project conversation', slug: `project-${randomUUID()}`, organizationId, projectId,
    teamId, type: 'standard', visibility: 'public',
  } })
  try {
    const target = await db.thread.create({ data: { channelId: destination.id } })
    const brief = await db.message.create({ data: { threadId: target.id, role: 'system', content: 'Assigned work' } })
    const child = await db.run.create({ data: {
      agentId, threadId: target.id, launchParentRunId: todoRun.id, triggerMessageId: brief.id,
    } })
    const childCandidate = { agentId, threadId: target.id, runId: child.id }
    await assertRunAdmission(db, childCandidate)
    const lineage = async (runId: string) => {
      const [proof] = await db.$queryRaw<Array<{ lineage: {
        triggerId: string; deliveryId: string; rootTriggerId: string; parentTriggerId: string;
        responsibleSubject: string; originSubject: string;
      } }>>`SELECT nested_lineage AS lineage FROM independent_run_admission_receipts WHERE run_id = ${runId}::uuid`
      return proof!.lineage
    }
    const delegated = await lineage(child.id)
    assert.notEqual(delegated.triggerId, todoReceipt.triggerId)
    assert.equal(delegated.parentTriggerId, todoReceipt.triggerId)
    assert.equal(delegated.rootTriggerId, todoReceipt.triggerId)
    assert.equal(delegated.responsibleSubject, subject)
    assert.equal(await runTriggerContributorsAreCurrent(db, child.id, { messageId: brief.id }), true)
    assert.equal(await runTriggerContributorsAreCurrent(db, child.id, { messageId: todo.id }), false)
    assert.equal(await runTriggerContributorsAreCurrent(db, child.id, {
      messageId: brief.id, batchMessageIds: [todo.id],
    }), false)
    assert.equal(await runTriggerContributorsAreCurrent(db, child.id, { messageId: brief.id, promptOverride: 'Other input' }), false)
    await assertRunAdmission(db, childCandidate)
    assert.deepEqual(await lineage(child.id), delegated)
    const successor = await db.run.create({ data: { agentId, threadId: target.id, continuationOfRunId: child.id } })
    await assertRunAdmission(db, { ...childCandidate, runId: successor.id })
    assert.deepEqual(await lineage(successor.id), delegated)
    const resumerRef = await db.user.create({ data: { displayName: 'Resumer', email: `${randomUUID()}@example.test`,
      uoaSub: hosted ? randomUUID() : null } })
    const resumer = resumerRef.id
    const restartBinding = { kind: 'run_restart', subjectId: successor.id, actorId: resumer }
    if (hosted) {
      for (const wrong of [null, subject]) {
        const receipt = await createReceipt({ ...restartBinding, uoaSubject: wrong })
        const refused = await db.run.create({ data: { agentId, threadId: target.id,
          restartOfRunId: successor.id, triggerDeliveryId: receipt.id } })
        await assert.rejects(assertRunAdmission(db, { ...childCandidate, runId: refused.id }),
          /INDEPENDENT_RUN_ADMISSION_REQUIRED/)
      }
    }
    const restarted = await createReceipt({ ...restartBinding, ...(hosted ? { uoaSubject: resumerRef.uoaSub } : {}) })
    const restart = await db.run.create({ data: { agentId, threadId: target.id,
      restartOfRunId: successor.id, triggerDeliveryId: restarted.id } })
    await assertRunAdmission(db, { ...childCandidate, runId: restart.id })
    const fresh = await lineage(restart.id)
    assert.equal(fresh.triggerId, restarted.triggerId)
    const [trigger] = await db.$queryRaw<Array<{ parent: string; root: string }>>`
      SELECT nested_parent_trigger_id AS parent, nested_root_trigger_id AS root
      FROM agent_triggers WHERE id = ${restarted.triggerId}::uuid`
    assert.deepEqual(trigger, { parent: delegated.triggerId, root: todoReceipt.triggerId })
    assert.equal(fresh.parentTriggerId, delegated.triggerId)
    assert.equal(fresh.originSubject, subject)
    assert.equal(fresh.responsibleSubject, resumerRef.uoaSub ?? resumer)
    if (hosted) {
      await db.user.update({ where: { id: resumer }, data: { uoaSub: randomUUID() } })
      assert.equal(await runTriggerContributorsAreCurrent(db, restart.id), false)
      assert.deepEqual(await lineage(restart.id), fresh)
    }
    await db.user.delete({ where: { id: resumer } })
    await db.agentTriggerDelivery.update({ where: { id: delegated.deliveryId }, data: { status: 'failed' } })
    assert.equal(await runTriggerContributorsAreCurrent(db, restart.id), false)
  } finally {
    await db.run.deleteMany({ where: { thread: { channelId: destination.id } } })
    await db.thread.deleteMany({ where: { channelId: destination.id } })
    await db.channel.delete({ where: { id: destination.id } })
  }

  const mailId = randomUUID()
  const mailReceipt = await createReceipt({ kind: 'mailbox_dispatch', subjectId: mailId, threadId })
  await db.agentMailboxMessage.create({ data: {
    id: mailId, organizationId, actorId: user.id, actorType: 'user', creationTeamId: teamId,
    toAgentId: agentId, channelId: channel.id, threadId, body: 'Start work', triggerDeliveryId: mailReceipt.id,
  } })
  const kickoff = await createKickoff({ clientMessageId: `mailbox:${mailId}` })
  const mailRun = await db.run.create({ data: {
    agentId, threadId, triggerMessageId: kickoff.id, triggerDeliveryId: mailReceipt.id,
  } })
  const mailCandidate = { runId: mailRun.id, agentId, threadId, actorContext: owner }
  await assert.rejects(assertRunAdmission(db, {
    ...mailCandidate, actorContext: { actor: { actorType: 'user', actorId: randomUUID() } },
  }), IndependentRunAdmissionError)
  await assertRunAdmission(db, mailCandidate)
}

databaseTest('bound human starts use a private home’s owning team and exact kickoff', t => verifyBoundStart(t, false))
databaseTest('hosted restart uses the subject captured by each explicit start', t => verifyBoundStart(t, true))

databaseTest('run admission needs causal evidence and preserves a proven legacy job', async (t) => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  t.after(async () => { try { await seed.cleanup() } finally { await db.$disconnect() } })
  const { agentId, threadId } = seed
  const fakePrompt = await db.message.create({ data: {
    threadId, agentId, role: 'assistant', content: 'A message is not ingress',
  } })
  const old = new Date('2000-01-01T00:00:00Z')
  const run = await db.run.create({ data: { agentId, threadId, triggerMessageId: fakePrompt.id, createdAt: old } })
  const candidate = { runId: run.id, agentId, threadId }
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)

  const childOfUnadmitted = await db.run.create({ data: { agentId, threadId, launchParentRunId: run.id } })
  await assert.rejects(
    assertRunAdmission(db, { ...candidate, runId: childOfUnadmitted.id }), IndependentRunAdmissionError,
  )
  await assert.rejects(db.queueJob.create({ data: { topic: 'run.execute', payload: candidate } }),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/)

  // Materialize the same physical queue row that would have existed before
  // the fence. The test-only permit is not a verified admission receipt.
  const job = await db.$transaction(async tx => {
    await recordRunAdmission(tx, run.id, false)
    return tx.queueJob.create({ data: { topic: 'run.execute', payload: candidate } })
  })
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)
  await db.queueJob.update({ where: { id: job.id }, data: { enqueuedAt: old } })
  await assert.rejects(assertRunAdmission(db, { ...candidate, runId: childOfUnadmitted.id }),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/)
  await assertRunAdmission(db, candidate)
  await db.queueJob.delete({ where: { id: job.id } })
  await assertRunAdmission(db, candidate)

  const child = await db.run.create({ data: { agentId, threadId, restartOfRunId: run.id } })
  await assert.rejects(assertRunAdmission(db, { ...candidate, runId: child.id }), /INDEPENDENT_RUN_ADMISSION_REQUIRED/)
  const otherTeam = await seedLiveness(db)
  t.after(otherTeam.cleanup)
  const foreignChild = await db.run.create({ data: {
    agentId: otherTeam.agentId, threadId: otherTeam.threadId, launchParentRunId: run.id,
  } })
  await assert.rejects(assertRunAdmission(db, { ...otherTeam, runId: foreignChild.id }), IndependentRunAdmissionError)

  const person = await db.user.create({ data: { displayName: 'Fixture', email: `${randomUUID()}@example.test` } })
  try {
    const thread = await db.thread.findUniqueOrThrow({ where: { id: threadId }, select: { channelId: true } })
    const message = await db.message.create({ data: {
      threadId, userId: person.id, role: 'user', content: 'A real conversation message',
    } })
    const reply = await db.run.create({ data: { agentId, threadId, triggerMessageId: message.id } })
    const replyCandidate = { ...candidate, runId: reply.id }
    await assert.rejects(assertRunAdmission(db, replyCandidate), IndependentRunAdmissionError)
    await db.queueJob.create({ data: {
      topic: 'orchestrate.decide', idempotencyKey: `orchestrate:${message.id}`,
      payload: { messageId: message.id, threadId, channelId: thread.channelId, channelAgents: [{ id: agentId }],
        actorContext: { actor: { actorType: 'user', actorId: person.id } } },
    } })
    await assert.rejects(assertRunAdmission(db, replyCandidate), IndependentRunAdmissionError)
    const channel = await db.channel.findUniqueOrThrow({ where: { id: thread.channelId } })
    const owner = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: person.id },
      tenant: { organizationId: channel.organizationId, teamId: channel.teamId },
      actionContext: { requestId: randomUUID() } })
    const source = { agentId, threadId, messageId: message.id, channelId: channel.id }
    await assert.rejects(db.$transaction(tx => admitConversationMessage(tx, owner, source)),
      /CHAT_START_AUTHORITY_REQUIRED/)
    await db.queueJob.delete({ where: { idempotencyKey: `orchestrate:${message.id}` } })
    const { delivery, id: ingressId } = await db.$transaction(tx => seedAdmittedChat(tx, {
      ...source, actorContext: owner, runId: reply.id,
    }))
    assert.deepEqual(await db.$transaction(tx => admitConversationMessage(tx, owner, source)),
      { ...delivery, replay: true })
    await assert.rejects(db.$transaction(tx =>
      admitConversationMessage(tx, owner, { ...source, agentId: randomUUID() })),
      /CHAT_START_AUTHORITY_REQUIRED/)
    await db.queueJob.delete({ where: { id: ingressId } })
    await assertRunAdmission(db, { ...replyCandidate, actorContext: owner })
    await assert.rejects(assertRunAdmission(db, { ...replyCandidate, actorContext: owner, messageId: randomUUID() }),
      IndependentRunAdmissionError)
    for (const other of [
      { ...owner, actor: { ...owner.actor, actorId: randomUUID() } },
      { ...owner, tenant: { ...owner.tenant, teamId: randomUUID() } },
      { ...owner, actionContext: { effectiveUserId: randomUUID() } },
      { ...owner, actionContext: { uoaIdentity: { subject: 'different-human' } } },
    ]) await assert.rejects(assertRunAdmission(db, { ...replyCandidate, actorContext: other }),
      IndependentRunAdmissionError)

  } finally {
    await db.user.delete({ where: { id: person.id } })
  }

  const bare = await db.run.create({ data: { agentId, threadId } })
  await assert.rejects(assertRunAdmission(db, { ...candidate, runId: bare.id }), IndependentRunAdmissionError)
  const [{ count }] = await db.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT count(*)::int AS count FROM independent_run_admission_receipts WHERE run_id = ${bare.id}::uuid
  `)
  assert.equal(count, 0)
})

databaseTest('a UOA chat admits each addressed agent once under the original subject', async t => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  const { agentId, threadId, organizationId } = seed
  const { channel } = await db.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const identity = { subject: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
    assuranceCredentialId: randomUUID(), tokenVersion: 1 }
  const person = await db.user.create({ data: { uoaSub: identity.subject } })
  const presence = await db.user.create({ data: { uoaSub: randomUUID() } })
  const second = await db.agent.create({ data: { name: 'Second recipient', organizationId, teamId: channel.teamId } })
  t.after(async () => {
    await db.uoaAssuranceCredential.deleteMany({ where: { id: identity.assuranceCredentialId } })
    await db.agent.delete({ where: { id: second.id } })
    await seed.cleanup()
    await db.user.deleteMany({ where: { id: { in: [person.id, presence.id] } } })
    await db.$disconnect()
  })
  await db.organization.update({ where: { id: organizationId }, data: { externalOrgId: identity.organizationId } })
  await db.team.update({ where: { id: channel.teamId }, data: {
    externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
  } })
  await db.uoaAssuranceCredential.create({ data: {
    id: identity.assuranceCredentialId, assuranceId: randomUUID(), subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    expiresAt: new Date(Date.now() + 600_000), ciphertext: 'fixture', iv: 'fixture', authTag: 'fixture',
  } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: person.id },
    tenant: { organizationId, teamId: channel.teamId },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity } })
  const message = await db.message.create({ data: { role: 'user', userId: person.id, threadId, content: 'Review together' } })
  const input = { agentId, threadId, channelId: channel.id, messageId: message.id }
  await db.queueJob.create({ data: { topic: 'orchestrate.decide', idempotencyKey: `orchestrate:${message.id}`,
    payload: { ...input, actorContext: actor,
      channelAgents: [{ id: agentId, principalUserId: presence.id }, { id: second.id }] } } })
  const addressed = AuthorizedActionContextSchema.parse({ ...actor,
    actionContext: { ...actor.actionContext, effectiveUserId: presence.id } })
  const admit = (target: string) => db.$transaction(tx =>
    admitConversationMessage(tx, target === agentId ? addressed : actor, { ...input, agentId: target,
      principalUserId: target === agentId ? presence.id : undefined }))
  const [one, retry, two] = await Promise.all([admit(agentId), admit(agentId), admit(second.id)])
  assert.equal(one.triggerDeliveryId, retry.triggerDeliveryId)
  assert.notEqual(one.replay, retry.replay)
  assert.notEqual(one.triggerDeliveryId, two.triggerDeliveryId)
  await assert.rejects(db.$transaction(tx => admitConversationMessage(tx,
    { ...actor, actionContext: { requestId: randomUUID() } }, { ...input, agentId: second.id })),
  /CHAT_START_AUTHORITY_REQUIRED/)
  const row = await db.agentTriggerDelivery.findUniqueOrThrow({ where: { id: one.triggerDeliveryId } })
  assert.equal((row.payload as Prisma.JsonObject)['uoaSubject'], identity.subject)
  const run = await db.run.create({ data: { agentId, threadId, triggerMessageId: message.id,
    principalUserId: presence.id, triggerId: one.triggerId, triggerDeliveryId: row.id } })
  const execution = { runId: run.id, agentId, threadId, actorContext: actor }
  await assert.rejects(assertRunAdmission(db, execution), IndependentRunAdmissionError)
  await assertRunAdmission(db, { ...execution, actorContext: { ...actor,
    actionContext: { ...actor.actionContext, effectiveUserId: presence.id } } })
  await db.run.update({ where: { id: run.id }, data: { status: 'completed' } })
  const legacyTurn = await db.message.create({ data: { role: 'user', userId: person.id,
    threadId, content: 'And here?' } })
  const legacy = { ...input, messageId: legacyTurn.id, principalUserId: presence.id }
  await seedConsumedChatIngress(db, { ...legacy, actorContext: actor })
  await db.runThreadPendingMessage.create({ data: { ...legacy, interactive: true, actorContext: {
    ...actor, actionContext: { ...actor.actionContext, effectiveUserId: presence.id },
  } } })
  const followup = await drainPendingThreadMessages(db, { agentId, threadId, principalUserId: presence.id })
  assert.ok(followup)
  const bound = await db.run.findUniqueOrThrow({ where: { id: followup }, include: { triggerDelivery: true } })
  assert.equal(bound.principalUserId, presence.id)
  assert.equal((bound.triggerDelivery?.payload as Prisma.JsonObject)['actorId'], person.id)
})

databaseTest('a legacy pending message needs its own authenticated sender and target', async t => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  const { agentId, threadId, organizationId } = seed
  const { channel } = await db.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const person = await db.user.create({ data: { displayName: 'Sender' } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: person.id },
    tenant: { organizationId, teamId: channel.teamId }, actionContext: { requestId: randomUUID() } })
  t.after(async () => {
    await seed.cleanup()
    await db.user.delete({ where: { id: person.id } })
    await db.$disconnect()
  })
  const pending = async (actorContext = actor) => {
    const message = await db.message.create({ data: { threadId, role: 'user', userId: person.id, content: 'Reply here' } })
    const source = { actorContext, agentId, threadId, messageId: message.id, channelId: channel.id }
    await db.runThreadPendingMessage.create({ data: { ...source, interactive: true } })
    return source
  }
  const denied = await pending()
  const wrongTeam = await pending(AuthorizedActionContextSchema.parse({ ...actor,
    actionContext: { ...actor.actionContext, teamId: randomUUID() } }))
  await seedConsumedChatIngress(db, wrongTeam)
  await assert.rejects(db.$transaction(tx => admitConversationMessage(tx, wrongTeam.actorContext, wrongTeam)),
    /CHAT_START_AUTHORITY_REQUIRED/)
  const permitted = await pending()
  await seedConsumedChatIngress(db, permitted)
  const runId = await drainPendingThreadMessages(db, { agentId, threadId })
  assert.ok(runId)
  const run = await db.run.findUniqueOrThrow({ where: { id: runId }, include: { triggerDelivery: true } })
  assert.deepEqual(run.drainedMessageIds, [permitted.messageId])
  assert.equal((run.triggerDelivery?.payload as Prisma.JsonObject)['subjectId'], permitted.messageId)
  assert.equal(await db.runThreadPendingMessage.count({ where: {
    messageId: { in: [denied.messageId, wrongTeam.messageId] },
  } }), 0)
})

databaseTest('every retained contributor must still have the admitted trigger generation', async (t) => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  t.after(async () => {
    try { await seed.cleanup() } finally { await db.$disconnect() }
  })
  const { agentId, threadId } = seed
  const trigger = await db.agentTrigger.create({ data: {
    agentId, type: 'scheduled', nextRunAt: new Date(), schedulerClaimId: randomUUID(),
  } })
  const latestTrigger = await db.agentTrigger.create({ data: { agentId, type: 'interval' } })
  const first = await db.agentTriggerDelivery.create({ data: {
    triggerId: trigger.id, source: 'scheduler', status: 'delivered',
  } })
  const latest = await db.agentTriggerDelivery.create({ data: {
    triggerId: latestTrigger.id, source: 'scheduler', status: 'delivered',
  } })
  const run = await db.run.create({ data: {
    agentId, threadId, triggerId: latestTrigger.id, triggerDeliveryId: latest.id,
    authorityCapturePending: false, authorizationOrigin: { actor: { actorType: 'user', actorId: randomUUID() } },
    drainedTriggerDeliveryIds: [first.id, latest.id],
  } })
  const candidate = { runId: run.id, agentId, threadId }
  await assertRunAdmission(db, candidate)

  const child = await db.run.create({ data: { agentId, threadId, launchParentRunId: run.id } })
  await assertRunAdmission(db, { ...candidate, runId: child.id })
  const grandchild = await db.run.create({ data: { agentId, threadId, launchParentRunId: child.id } })
  await assertRunAdmission(db, { ...candidate, runId: grandchild.id })

  await db.agentTrigger.update({ where: { id: trigger.id }, data: {
    status: 'paused', schedulerClaimId: null, nextRunAt: null,
  } })
  assert.equal(await runTriggerContributorsAreCurrent(db, run.id), true)
  await db.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false } })
  assert.equal(await runTriggerContributorsAreCurrent(db, run.id), false)
  assert.equal(await runTriggerContributorsAreCurrent(db, grandchild.id), false)
  const lateChild = await db.run.create({ data: { agentId, threadId, launchParentRunId: grandchild.id } })
  await assert.rejects(assertRunAdmission(db, { ...candidate, runId: lateChild.id }), IndependentRunAdmissionError)
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)

  const direct = await db.run.create({ data: { agentId, threadId } })
  const directTrigger = await db.agentTrigger.create({ data: { agentId, type: 'interval' } })
  const delivery = await db.agentTriggerDelivery.create({ data: {
    triggerId: directTrigger.id, source: 'scheduler', status: 'delivered',
  } })
  await db.run.update({ where: { id: direct.id },
    data: { triggerId: directTrigger.id, triggerDeliveryId: delivery.id } })
  await assertRunAdmission(db, { ...candidate, runId: direct.id })
  await db.agentTrigger.delete({ where: { id: directTrigger.id } })
  assert.equal(await runTriggerContributorsAreCurrent(db, direct.id), false)
})

databaseTest('manual mailbox work requires its exact receipt, sender and hidden kickoff', async (t) => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  t.after(async () => {
    try { await seed.cleanup() } finally { await db.$disconnect() }
  })
  const { agentId, organizationId, threadId } = seed
  const { channel } = await db.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const actorId = randomUUID()
  const mailId = randomUUID()
  const trigger = await db.agentTrigger.create({ data: { agentId, type: 'manual', enabled: false, status: 'paused' } })
  const delivery = await db.agentTriggerDelivery.create({ data: {
    triggerId: trigger.id, source: 'explicit_human_start', status: 'delivered',
    payload: { kind: 'mailbox_dispatch', subjectId: mailId, actorId, organizationId,
      teamId: channel.teamId, channelId: channel.id, threadId },
  } })
  await db.agentMailboxMessage.create({ data: {
    id: mailId, actorId, actorType: 'user', body: 'Check the plan', toAgentId: agentId, organizationId,
    creationTeamId: channel.teamId, channelId: channel.id, threadId, triggerDeliveryId: delivery.id,
  } })
  const message = await db.message.create({ data: {
    threadId, role: 'system', content: 'Mailbox dispatch', clientMessageId: `mailbox:${mailId}`,
  } })
  const run = await db.run.create({ data: { agentId, threadId, triggerMessageId: message.id } })
  const candidate = { agentId, threadId, runId: run.id, actorContext: { actor: { actorType: 'user', actorId } } }
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)

  const unrelated = await db.message.create({ data: { threadId, role: 'system', content: 'Other work' } })
  await db.run.update({ where: { id: run.id }, data: {
    triggerDeliveryId: delivery.id, triggerMessageId: unrelated.id,
  } })
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)
  await db.run.update({ where: { id: run.id }, data: { triggerMessageId: message.id } })
  await assert.rejects(assertRunAdmission(db, {
    ...candidate, actorContext: { actor: { actorType: 'user', actorId: randomUUID() } },
  }), IndependentRunAdmissionError)
  await assertRunAdmission(db, candidate)
})
