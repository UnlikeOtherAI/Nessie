import assert from 'node:assert/strict'
import { resumeSuspendedRun } from '@nessie/team-admin'
import { runHasCurrentStartOccurrence } from '@nessie/db'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { startRoomHarness, type Room, type RoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

// Who may pick up the saved work of a run that stopped at a budget ceiling.
//
// The worker auto-loads a checkpoint by conversation — the newest unconsumed
// one in the run's thread and reply root — so that a plain "keep going" reply
// resumes it. In a shared room the next run in that conversation can be
// anything: the agent's own schedule, another agent, another member's
// question. Each used to claim the checkpoint first and ask afterwards whether
// it could read it (docs/standards/tech-and-run-budgets.md → "Three kinds of
// checkpoint", docs/standards/disclosure-boundaries.md).
//
// Every run here goes through the real run executor with the mock provider;
// the checkpoint is written by the real `persistRunCheckpoint`.

const WORK = 'Reviewed the public vendor catalogue; two pricing checks remain. PUBLIC-WORK-42.'
const NOTE = 'Compared four of the six vendors; Acme and Globex remain, pricing pages bookmarked.'

const assertNoResumeSummary = (requests: string[]) => {
  const main = requests.filter(body => {
    const request = JSON.parse(body) as { messages: Array<{ role?: string; content?: string }> }
    return !(request.messages[0]?.role === 'system'
      && request.messages[0].content?.startsWith('[nessie.follow_up_review.v1]\n'))
  })
  assert.equal(main.length, 1, 'handover makes one main request and no checkpoint/compaction summary')
}

type Fixture = Room & { aliceId: string; bobId: string; planningId: string }

// Alice's real source execution admits exact context, measured usage and
// meaningful progress in the room. The fixture then persists an unfinished
// checkpoint through the canonical writer. `restricted` stamps
// them with the private planning room Alice drew on — which the schedule's
// owner is also in, and Bob is not.
const seedStoppedRun = async (
  harness: RoomHarness,
  s: Fixture,
  input: { agentId?: string; restricted: boolean; cloudModelPin?: { provider: string; model: string } },
): Promise<string> => {
  const { prisma } = harness
  const { persistRunCheckpoint } = await import('../../src/run/execute/checkpoint.js')
  const agentId = input.agentId ?? s.agentId
  const stopped = await harness.ask(s, { agentId, asUserId: s.aliceId, cloudModelPin: input.cloudModelPin,
    question: 'Which vendor should we pick?', replyPlacement: 'channel',
    text: WORK })
  const run = await prisma.run.findUniqueOrThrow({ where: { id: stopped.runId } })
  const task = await prisma.task.findFirstOrThrow({ where: { runId: run.id } })
  assert.ok(run.contextView, 'the source executed with its exact durable assignment manifest')
  assert.ok(run.goalBudgetState, 'the source has observed finite root usage')
  assert.ok(JSON.stringify(run.contextView).includes(WORK), 'closed meaningful work is durable')
  return persistRunCheckpoint(prisma, {
    investigation: {},
    agentId,
    basis: input.restricted ? [{ scopeId: s.planningId, scopeType: 'channel' }] : [],
    disclosureSources: input.restricted ? [{ sourceAuthorUserId: s.aliceId, sourceChannelId: s.planningId }] : [],
    generation: 1,
    note: NOTE,
    organizationId: s.organizationId,
    reason: 'token_limit',
    rootMessageId: null,
    runId: run.id,
    sources: [],
    taskId: task.id,
    threadId: s.roomThreadId,
  })
}

runDatabaseTest('a checkpoint in a shared room', async (t) => {
  const harness = await startRoomHarness()
  t.after(harness.close)
  const { ask, fire, prisma, readableBy } = harness

  const withFixture = async (
    st: { after: (fn: () => Promise<void>) => void },
    body: (s: Fixture) => Promise<void>,
  ): Promise<void> => {
    const room = await harness.seedRoom(st, ['Ondrej', 'Alice', 'Bob'])
    const planning = await prisma.channel.create({
      data: {
        label: 'planning',
        organizationId: room.organizationId,
        projectId: room.projectId,
        slug: `planning-${room.roomId.slice(0, 8)}`,
        teamId: room.teamId,
        type: 'standard',
        visibility: 'private',
      },
    })
    await prisma.channelMember.createMany({
      data: [room.ownerId, room.people['Alice']!].map((userId) => ({ channelId: planning.id, userId })),
    })
    await body({ ...room, aliceId: room.people['Alice']!, bobId: room.people['Bob']!, planningId: planning.id })
  }

  const consumedBy = async (checkpointId: string): Promise<string | null> =>
    (await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })).consumedByRunId

  // Alice keeps going in the conversation the notes came from.
  const aliceContinues = (s: Fixture) => ask(s, {
    asUserId: s.aliceId,
    question: 'Keep going, please.',
    replyPlacement: 'channel',
    text: 'Picking up from Acme and Globex.',
  })

  await t.test('the agent\'s own schedule leaves a person\'s checkpoint to them', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false })

      const joke = await fire(s, 'Why did the math book look sad? It had too many problems.')
      assert.ok(!joke.sent.includes(NOTE), 'the schedule is not handed Alice\'s working notes')
      assert.equal(await consumedBy(checkpointId), null, 'the schedule does not consume them')

      const resumed = await aliceContinues(s)
      assert.ok(resumed.sent.includes(NOTE), 'Alice\'s "keep going" still resumes her work')
      assert.equal(await consumedBy(checkpointId), resumed.runId)
    })
  })

  await t.test('a restricted checkpoint the schedule\'s owner may read does not restrict the post', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: true })

      const joke = await fire(s, 'Why don\'t scientists trust atoms? Because they make up everything.')
      assert.equal(await consumedBy(checkpointId), null)
      assert.deepEqual(joke.posted.basisScopes, [])
      assert.equal(await readableBy(s, s.bobId, joke.posted), true)
    })
  })

  await t.test('a member who may not read a checkpoint leaves it for one who may', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: true })

      const bobs = await ask(s, {
        asUserId: s.bobId,
        question: 'Anyone up for lunch?',
        replyPlacement: 'channel',
        text: 'Lunch sounds good.',
      })
      assert.ok(!bobs.sent.includes(NOTE))
      assert.equal(await consumedBy(checkpointId), null, 'Bob\'s turn does not consume what it cannot read')

      const resumed = await aliceContinues(s)
      assert.ok(resumed.sent.includes(NOTE), 'Alice can still keep going')
      assert.equal(await consumedBy(checkpointId), resumed.runId)
      assert.equal(await readableBy(s, s.bobId, resumed.posted), false, 'and her answer stays restricted')
    })
  })

  await t.test('a member who may read a checkpoint may continue it, as the Continue press allows', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: true })

      const owners = await ask(s, {
        asUserId: s.ownerId,
        question: 'Carry on with the vendors.',
        replyPlacement: 'channel',
        text: 'Carrying on with Acme and Globex.',
      })
      assert.ok(owners.sent.includes(NOTE))
      assert.equal(await consumedBy(checkpointId), owners.runId)
      const reply = await prisma.run.findUniqueOrThrow({ where: { id: owners.runId } })
      assert.ok(reply.continuationOfRunId && reply.triggerDeliveryId)
      const prior = await prisma.run.findUniqueOrThrow({ where: { id: reply.continuationOfRunId } })
      assert.ok(prior.triggerDeliveryId)
      const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: reply.id } })
      assert.ok(receipt.triggerDeliveryIds.includes(reply.triggerDeliveryId))
      assert.ok(receipt.triggerDeliveryIds.includes(prior.triggerDeliveryId))
      assert.equal(receipt.writePermit, null)
      const lineage = receipt.nestedLineage
      assert.ok(lineage && typeof lineage === 'object' && !Array.isArray(lineage))
      assert.equal(lineage.rootDeliveryId, prior.triggerDeliveryId)
      assert.equal(lineage.responsibleSubject, s.aliceId)
    })
  })

  await t.test('a readable teammate inherits exact managed work and evidence despite changed Agent settings', async (st) => {
    await withFixture(st, async (s) => {
      await prisma.agent.update({ where: { id: s.agentId }, data: { contextStrategy: 'agent_managed' } })
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false,
        cloudModelPin: { provider: 'openai', model: 'gpt-4o-mini' } })
      const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })
      const original = await prisma.run.findUniqueOrThrow({ where: { id: checkpoint.runId } })
      const evidence = await prisma.runContextEvidence.findMany({ where: { runId: original.id, contextKey: 'root' } })
      assert.ok(evidence.length, 'actual source work has durable original evidence')
      await prisma.agent.update({ where: { id: s.agentId },
        data: { contextStrategy: 'standard', provider: 'openai', model: 'gpt-4o' } })
      const resumed = await ask(s, { asUserId: s.bobId, question: 'Continue the public comparison.',
        replyPlacement: 'channel', text: 'Completing the pricing checks.' })
      assertNoResumeSummary(resumed.requests)
      assert.equal(JSON.parse(resumed.requests[0]!).model, 'gpt-4o-mini', 'the provider receives the original cloud pin')
      assert.ok(resumed.sent.includes('Which vendor should we pick?'))
      assert.ok(resumed.sent.includes(WORK))
      assert.ok(resumed.sent.includes(NOTE))
      const successor = await prisma.run.findUniqueOrThrow({ where: { id: resumed.runId } })
      assert.equal(successor.contextStrategy, original.contextStrategy)
      assert.equal(successor.contextPolicyRevision, original.contextPolicyRevision)
      assert.equal(successor.outcomeModel, original.outcomeModel)
      assert.equal(successor.outcomeModelProvider, original.outcomeModelProvider)
      assert.equal(successor.goalBudgetRootRunId, original.id)
      assert.equal(successor.continuationOfRunId, original.id)
      assert.equal(await consumedBy(checkpointId), resumed.runId)
      assert.deepEqual((await prisma.run.findUniqueOrThrow({ where: { id: original.id } })).contextView,
        original.contextView, 'handover does not rewrite the predecessor manifest')
      const expanded = await Promise.all(evidence.map(row => harness.readEvidence(resumed.runId, row.id)))
      assert.ok(JSON.stringify(expanded).includes(WORK), 'the actual successor may expand original meaningful work')
      const { admitContextPredecessor } = await import('../../src/run/execute/context-predecessor-admission.js')
      const { readContextView } = await import('../../src/run/execute/context-state-store.js')
      const view = (await readContextView(prisma, original.id))!
      const admission = { prisma, sourceRunId: original.id, successorRunId: resumed.runId, view,
        scope: { work: resumed.runId, team: s.teamId, principal: `user:${s.bobId}` } }
      await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'private' } })
      await assert.rejects(admitContextPredecessor(admission), /original actor|shared continuation/)
      await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'team' } })
      for (const privatePin of [
        { modelSubscriptionEpoch: 1 }, { localInferenceHostEpoch: 1 },
        { delegationRootRunId: original.id }, { principalUserId: s.aliceId },
      ]) {
        await prisma.run.update({ where: { id: original.id }, data: privatePin })
        await assert.rejects(admitContextPredecessor(admission), /original actor|shared continuation/)
        await prisma.run.update({ where: { id: original.id }, data: {
          modelSubscriptionEpoch: null, localInferenceHostEpoch: null,
          delegationRootRunId: null, principalUserId: null,
        } })
      }
      await prisma.run.update({ where: { id: resumed.runId }, data: { continuationOfRunId: null } })
      await assert.rejects(admitContextPredecessor(admission), /original actor|shared continuation/,
        'a shared budget root is never a handover grant')
      await prisma.run.update({ where: { id: resumed.runId }, data: { continuationOfRunId: original.id } })
      await assert.rejects(admitContextPredecessor({ ...admission,
        scope: { ...admission.scope, team: s.organizationId } }), /selected team/)
      await prisma.message.update({ where: { id: original.triggerMessageId! }, data: { deletedAt: new Date() } })
      await assert.rejects(harness.readEvidence(resumed.runId, evidence[0]!.id), /revoked/)
    })
  })

  await t.test('an advisory organization target preserves an inherited cloud route and allows completion', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false,
        cloudModelPin: { provider: 'openai', model: 'gpt-4o-mini' } })
      const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })
      const source = await prisma.run.findUniqueOrThrow({ where: { id: checkpoint.runId } })
      assert.equal(source.outcomeProfileRevisionId, null, 'the existing cloud pin has no job profile authority')
      await prisma.budget.create({ data: { organizationId: s.organizationId, scopeType: 'organization',
        scopeId: s.organizationId, tokenLimit: 1, mode: 'degrade', blockHumansWhenOver: true,
        degradeProvider: 'openai', degradeModel: 'gpt-4o' } })
      const continued = await ask(s, { asUserId: s.bobId, question: 'Continue the public comparison.',
        replyPlacement: 'channel', text: 'Completed the public comparison.' })
      assert(continued.requests.length > 0, 'effort targets do not refuse main or utility requests')
      const successor = await prisma.run.findUniqueOrThrow({ where: { id: continued.runId } })
      assert.equal(successor.outcomeModel, source.outcomeModel)
      assert.equal(successor.outcomeModelProvider, source.outcomeModelProvider)
      assert.equal(successor.goalBudgetRootRunId, source.id)
      const root = await prisma.run.findUniqueOrThrow({ where: { id: source.id } })
      assert.notDeepEqual(root.goalBudgetState, source.goalBudgetState, 'completion retains new actual usage')
    })
  })

  await t.test('ordinary replies cannot claim a checkpoint owned by an explicit Goal', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false })
      const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })
      const sourceJob = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['runId'], equals: checkpoint.runId } } })
      const source = RunExecuteJobPayloadSchema.parse(sourceJob.payload)
      const { createConversationGoal } = await import('@nessie/team-admin')
      try {
        await createConversationGoal(prisma, source.actorContext, { sourceRunId: checkpoint.runId,
          spec: { schemaVersion: 1, objective: 'Compare vendors',
            criteria: [{ id: 'comparison', requirement: 'Compare the remaining prices.', required: true }] } })
        const reply = await ask(s, { asUserId: s.bobId, question: 'Start separate shared work.',
          replyPlacement: 'channel', text: 'Starting the separate comparison.' })
        const current = await prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
        assert.equal(current.goalOwnerId, null)
        assert.equal(current.continuationOfRunId, null)
        assert.equal(await consumedBy(checkpointId), null)
      } finally {
        await prisma.outcomeJob.deleteMany({ where: { organizationId: s.organizationId } })
      }
    })
  })

  await t.test('revoked admitted sources roll back an automatic reply checkpoint claim', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false })
      const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })
      const original = await prisma.run.findUniqueOrThrow({ where: { id: checkpoint.runId } })
      await prisma.message.update({ where: { id: original.triggerMessageId! }, data: { deletedAt: new Date() } })
      const reply = await ask(s, { asUserId: s.bobId, question: 'Start a fresh comparison.',
        replyPlacement: 'channel', text: 'Starting with the currently available material.' })
      assert.equal(await consumedBy(checkpointId), null, 'source denial rolls back the tentative checkpoint claim')
      const current = await prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
      assert.equal(current.continuationOfRunId, null)
      assert.equal(current.goalBudgetRootRunId, current.id)
      assert.deepEqual((await prisma.run.findUniqueOrThrow({ where: { id: original.id } })).goalBudgetState,
        original.goalBudgetState, 'a refused handover never spends or renews its predecessor budget')
    })
  })

  await t.test('Continue by a readable teammate keeps the source policy, actor and exact work', async (st) => {
    await withFixture(st, async (s) => {
      await prisma.agent.update({ where: { id: s.agentId }, data: { contextStrategy: 'agent_managed' } })
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false })
      const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })
      const original = await prisma.run.findUniqueOrThrow({ where: { id: checkpoint.runId } })
      const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['runId'], equals: original.id } } })
      const prior = RunExecuteJobPayloadSchema.parse(job.payload)
      await prisma.agent.update({ where: { id: s.agentId }, data: { contextStrategy: 'standard' } })
      const actor = { ...prior.actorContext, actor: { actorType: 'user' as const, actorId: s.bobId, roles: ['member'] },
        actionContext: { ...prior.actorContext.actionContext, effectiveUserId: s.bobId } }
      const continuation = await prisma.$transaction(tx => resumeSuspendedRun(tx, {
        runId: original.id, suspendedStatus: null, organizationId: s.organizationId,
        resumeActorContext: actor, resumedByUserId: s.bobId, interactive: true,
        triggerMessageId: original.triggerMessageId!, queueKeyPrefix: 'run:shared-continue-fixture',
      }))
      const resumed = await harness.execute(continuation.runId, 'Completed the shared vendor comparison.')
      assert.ok(resumed.sent.includes(WORK))
      assertNoResumeSummary(resumed.requests)
      assert.ok(resumed.sent.includes('Which vendor should we pick?'))
      const successor = await prisma.run.findUniqueOrThrow({ where: { id: resumed.runId } })
      assert.equal(successor.contextStrategy, original.contextStrategy)
      assert.equal(successor.contextPolicyRevision, original.contextPolicyRevision)
      assert.equal(successor.goalBudgetRootRunId, original.id)
      assert.equal((successor.contextView as { manifest: { scope: { principal: string } } }).manifest.scope.principal,
        `user:${s.aliceId}`, 'the successor keeps the original work authority')
      const resumedJob = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['runId'], equals: successor.id } } })
      assert.equal(RunExecuteJobPayloadSchema.parse(resumedJob.payload).resumedByUserId, s.bobId,
        'the Continue press still records the teammate who resumed the work')
      assert.deepEqual((await prisma.run.findUniqueOrThrow({ where: { id: original.id } })).contextView,
        original.contextView)
    })
  })

  const stopScheduledRun = async (s: Fixture, manual = false) => {
    const { persistRunCheckpoint } = await import('../../src/run/execute/checkpoint.js')
    const text = 'Research took longer than planned.'
    const stopped = manual ? await harness.runNow(s, s.aliceId, text) : await fire(s, text)
    const stoppedJob = await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: stopped.runId } },
    })
    const source = RunExecuteJobPayloadSchema.parse(stoppedJob.payload)
    const checkpointId = await persistRunCheckpoint(prisma, {
      investigation: {},
      agentId: s.agentId,
      basis: [],
      disclosureSources: [],
      generation: 1,
      note: NOTE,
      organizationId: s.organizationId,
      reason: 'token_limit',
      rootMessageId: null,
      runId: stopped.runId,
      sources: [],
      taskId: source.taskId,
      threadId: s.roomThreadId,
    })
    return { stopped, checkpointId, source }
  }

  await t.test('a team Run now checkpoint waits for its invoker to regain room access', async st => {
    await withFixture(st, async s => {
      const { checkpointId, stopped } = await stopScheduledRun(s, true)
      const member = { channelId: s.roomId, userId: s.aliceId }
      assert.equal((await prisma.channelMember.deleteMany({ where: member })).count, 1)
      for (const question of ['What can we check?', 'What comes next?']) {
        assert.equal(await runHasCurrentStartOccurrence(prisma, stopped.runId), true)
        const reply = await ask(s, { asUserId: s.bobId, question, replyPlacement: 'channel', text: 'A fresh answer.' })
        const current = await prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
        assert.equal(current.continuationOfRunId, null)
        assert.equal(await consumedBy(checkpointId), null)
        assert.ok(!reply.sent.includes(NOTE))
      }
      await prisma.channelMember.create({ data: member })
      const resumed = await ask(s, { asUserId: s.bobId, question: 'Continue.',
        replyPlacement: 'channel', text: 'Here is the result.', beforeExecute: async runId => {
          const { createUoaHumanAdmission } = await import('@nessie/runtime')
          const { HumanAuthorityDeferredError } = await import('../../src/run/human-authority.js')
          const admission = createUoaHumanAdmission(prisma)
          const prepare = admission.prepare.bind(admission)
          admission.prepare = async (scope, options) => scope.userId === s.aliceId
            ? { decision: { status: 'unavailable' } } : prepare(scope, options)
          await assert.rejects(harness.dispatch(runId, { humanAuthorityAdmission: admission }),
            error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
          assert.equal(await consumedBy(checkpointId), null)
          const pending = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
          assert.equal(pending.status, 'pending')
          assert.equal(pending.continuationOfRunId, null)
          const proof = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId } })
          assert.equal(proof.nestedLineage, null)
        } })
      assert.equal(await consumedBy(checkpointId), resumed.runId)
      assert.ok(resumed.sent.includes(NOTE))
    })
  })

  for (const disabled of [false, true]) {
    await t.test(`a reply respects a ${disabled ? 'disabled' : 'current'} schedule's checkpoint`, async st => {
      await withFixture(st, async s => {
        const { checkpointId, stopped } = await stopScheduledRun(s)
        if (disabled) await prisma.agentTrigger.update({ where: { id: s.triggerId },
          data: { enabled: false, status: 'paused' } })
        const reply = await ask(s, { asUserId: s.ownerId, question: 'Continue the research.',
          replyPlacement: 'channel', text: 'Here is the next result.' })
        const current = await prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
        assert.notEqual(current.triggerId, s.triggerId)
        assert.equal(current.continuationOfRunId, disabled ? null : stopped.runId)
        assert.equal(await consumedBy(checkpointId), disabled ? null : reply.runId)
        assert.equal(reply.sent.includes(NOTE), !disabled)
      })
    })
  }

  // A schedule's run that stopped at a ceiling continues on its own. When its
  // continuation found the thread busy it used to leave the work to the run
  // holding it — which resumes nothing it was not handed — so now it waits.
  await t.test('an automation\'s continuation waits for a busy thread, then resumes', async (st) => {
    await withFixture(st, async (s) => {
      const { RunAutoContinuationJobPayloadSchema } = await import('@nessie/schemas')
      const { startAutoContinuation } = await import('../../src/run/execute/continuation.js')
      const { stopped, checkpointId, source } = await stopScheduledRun(s)
      // Something else of this agent's is running in the room.
      const holder = await prisma.run.create({
        data: { agentId: s.agentId, status: 'running', threadId: s.roomThreadId },
      })

      const continuation = {
        attempt: 1,
        checkpointId,
        source,
        stoppedRun: {
          agentId: s.agentId,
          channelId: s.roomId,
          id: stopped.runId,
          organizationId: s.organizationId,
          principalUserId: null,
          replyPlacement: 'channel' as const,
          threadId: s.roomThreadId,
        },
      }
      assert.equal(await startAutoContinuation(prisma, continuation), null)
      assert.equal(await consumedBy(checkpointId), null)
      const waiting = await prisma.queueJob.findFirstOrThrow({
        where: { idempotencyKey: `run:continue:wait:${checkpointId}:2` },
      })
      assert.equal(waiting.topic, 'run.auto_continuation')

      await prisma.run.update({ where: { id: holder.id }, data: { finishedAt: new Date(), status: 'completed' } })
      const resumedRunId = await startAutoContinuation(prisma,
        RunAutoContinuationJobPayloadSchema.parse(waiting.payload))
      assert.ok(resumedRunId)
      assert.equal(await consumedBy(checkpointId), resumedRunId)
      assert.equal(
        (await prisma.run.findUniqueOrThrow({ where: { id: resumedRunId } })).continuationOfRunId,
        stopped.runId,
      )
      const resumed = await harness.execute(resumedRunId, 'Here is the joke, finally.')
      assert.ok(resumed.sent.includes(NOTE), 'the continuation resumes from the notes it was handed')
    })
  })

  await t.test('another agent in the room does not take it', async (st) => {
    await withFixture(st, async (s) => {
      const checkpointId = await seedStoppedRun(harness, s, { restricted: false })
      const other = await prisma.agent.create({
        data: { name: 'Standup', organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
      })
      await prisma.agentBinding.create({ data: { agentId: other.id, channelId: s.roomId } })

      const standup = await ask(s, {
        agentId: other.id,
        asUserId: s.aliceId,
        question: 'Post the standup reminder.',
        replyPlacement: 'channel',
        text: 'Standup in five minutes.',
      })
      assert.ok(!standup.sent.includes(NOTE), 'another agent is not handed this agent\'s notes')
      assert.equal(await consumedBy(checkpointId), null)
    })
  })
})
