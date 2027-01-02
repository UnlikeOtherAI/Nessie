import assert from 'node:assert/strict'
import { hashJsonValue } from '@deep/agent'
import type { Prisma } from '@prisma/client'
import { getPlatformSkill, unpublishPlatformSkill, updatePlatformSkillPage } from '@nessie/knowledge'
import { resumeSuspendedRun } from '@nessie/team-admin'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { sourceReceiptFromSink } from '../../src/run/execute/context-source-receipt.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { RunSkillPolicySnapshotSchema } from '../../src/run/execute/run-skill-admission.js'
import { personContext, type OneOnOneHarness, type OneOnOneRoom } from './one-on-one-run-fixture.js'
import { ROOT_BODY, skillBehaviorFixture } from './platform-skill-behavior.fixture.js'
import { runDatabaseTest } from './support.js'

type Started = Awaited<ReturnType<OneOnOneHarness['startRun']>>

const continueFromButton = async (h: OneOnOneHarness, room: OneOnOneRoom, source: Started) => {
  const { runId } = await h.prisma.$transaction(tx => resumeSuspendedRun(tx, {
    runId: source.runId, suspendedStatus: null, organizationId: room.organizationId,
    resumeActorContext: personContext(room, room.people[0]!), resumedByUserId: room.people[0]!,
    interactive: true, triggerMessageId: source.messageId, queueKeyPrefix: 'run:skill-fixture',
  }))
  const job = await h.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:skill-fixture:${runId}` } })
  return { runId, payload: RunExecuteJobPayloadSchema.parse(job.payload) }
}

export const registerReplySkillTests = (
  useHarness: () => Promise<OneOnOneHarness>,
  pause: (h: OneOnOneHarness, room: OneOnOneRoom, flags: { pause: boolean }) => Promise<Started>,
) => {
  for (const mode of ['reply', 'republish and Continue', 'withdraw'] as const) {
    runDatabaseTest(`T4: published catalogue at a tool boundary, ${mode}`, async t => {
      const h = await useHarness()
      const room = await h.seedRoom(t)
      const f = await skillBehaviorFixture()
      t.after(f.cleanup)
      const { id, releaseId } = f.relevant
      await h.prisma.agent.update({ where: { id: room.agentId }, data: {
        toolPolicy: { tool_catalog: true, skills_list: true, skill_read: true },
      } })
      const source = await pause(h, room, { pause: true })
      await h.deliver(source.runId)
      const view = await readContextView(h.prisma, source.runId)
      assert.ok(view?.sourceReceipts.some(r => r.versions.some(v =>
        v.kind === 'platform_skill_release' && v.id === id && v.version === releaseId)))
      let expected = releaseId
      if (mode === 'republish and Continue') {
        const page = await f.prisma.platformSkillPage.findFirstOrThrow({ where: { skillId: id, path: 'SKILL.md' } })
        await updatePlatformSkillPage(f.prisma, f.user.id, id, page.id,
          { revision: page.revision, body: ROOT_BODY + '\nRevised instructions.\n' })
        expected = (await f.publish(id)).releaseId
        assert.notEqual(expected, releaseId)
      } else if (mode === 'withdraw') {
        await unpublishPlatformSkill(f.prisma, f.user.id, id, (await getPlatformSkill(f.prisma, id)).revision)
      }
      const next = mode === 'republish and Continue' ? await continueFromButton(h, room, source)
        : await h.startRun(room, 'Carry on, please.')
      h.script('Done.')
      await h.executeRunJob(h.pipeline.deps, next.payload, { attempt: 1, maxAttempts: 3 })
      const row = await h.prisma.run.findUniqueOrThrow({ where: { id: next.runId } })
      const note = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: source.runId } })
      assert.equal(row.status, 'completed')
      assert.equal(row.continuationOfRunId, mode === 'withdraw' ? null : source.runId)
      assert.equal(note.consumedByRunId, mode === 'withdraw' ? null : next.runId)
      const pins = RunSkillPolicySnapshotSchema.parse(row.skillPolicySnapshot)
      assert.equal(pins.releases.find(r => r.skillId === id)?.releaseId, mode === 'withdraw' ? undefined : expected)
      if (mode !== 'withdraw') {
        assert.match(h.requests[0]!, /Opening the quarter/)
        const resumed = await readContextView(h.prisma, next.runId)
        assert.ok(resumed?.sourceReceipts.some(r => r.versions.some(v =>
          v.kind === 'platform_skill_release' && v.id === id && v.version === releaseId)))
      }
      await h.deliver(next.runId)
    })
  }

  runDatabaseTest('a removed source cited only by the checkpoint note rolls back the reply claim', async t => {
    const h = await useHarness()
    const room = await h.seedRoom(t)
    const source = await pause(h, room, { pause: true })
    await h.deliver(source.runId)
    const view = await readContextView(h.prisma, source.runId)
    assert.ok(view)
    const sink = createConsumedSourceSink()
    const removed = await h.prisma.message.create({ data: { role: 'assistant', threadId: room.threadId,
      content: 'Removed evidence', deletedAt: new Date() } })
    sink.recordAdmittedVersion!({ kind: 'message', id: removed.id, version: '1', hash: hashJsonValue(removed.content) })
    view.sourceReceipts.push(sourceReceiptFromSink('archived', sink))
    await h.prisma.run.update({ where: { id: source.runId }, data: {
      contextView: view as unknown as Prisma.InputJsonValue,
    } })
    const next = await h.startRun(room, 'How much remains?')
    h.script('Please confirm the starting point.')
    await h.executeRunJob(h.pipeline.deps, next.payload, { attempt: 1, maxAttempts: 3 })
    const row = await h.prisma.run.findUniqueOrThrow({ where: { id: next.runId } })
    assert.equal(row.status, 'completed')
    assert.equal(row.continuationOfRunId, null)
    assert.equal((await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: source.runId } }))
      .consumedByRunId, null)
    await h.deliver(next.runId)
  })
}
