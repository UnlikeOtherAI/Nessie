import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { workflowStarter } from '@nessie/schemas'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { coordinationFixture } from './dev-ticket-coordination-fixture.js'
import type { seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

type Parent = ReturnType<typeof ticketWorkToolContext>
type TicketWorkSeed = Awaited<ReturnType<typeof seedTicketWork>>

export function registerCancelledQueueTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('confirms publish, wait and send behind unstarted cancelled runs while failing closed on unsafe states',
    async () => {
      const { ctx, seed } = fixture()
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      const original = f.remote.latest
      assert.ok(original)
      f.finish()
      f.remote.earlierCancellation = randomUUID()
      f.remote.queued = randomUUID()
      f.remote.cancelled = true

      // A started cancelled run superseded the recorded turn and must still fail closed.
      f.remote.queueStarted = true
      await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
        f.ctx, f.connect, f.routes), /workspace is not confirmed/)
      await assert.rejects(f.send('Do not send behind a started cancellation'), /workspace is not confirmed/)
      f.remote.queueStarted = false

      // A queued follow-up or active background reviewer must still fail closed.
      f.remote.heldRun = 'queued'
      await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
        f.ctx, f.connect, f.routes), /workspace is not confirmed/)
      f.remote.heldRun = null
      f.remote.child = true
      await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
        f.ctx, f.connect, f.routes), /workspace is not confirmed/)
      f.remote.child = false

      // Workflow work units keep their strict latestRunId fence.
      const rollback = new Error('rollback workflow fixture')
      const writer = await f.prisma.devTicketWriter.findUniqueOrThrow({ where: { id: f.sessionId } })
      await assert.rejects(f.prisma.$transaction(async tx => {
        const graph = JSON.parse(JSON.stringify(workflowStarter('Blank')))
        const definition = await tx.workflowDefinition.create({ data: { name: 'Cancelled queue confirm',
          organizationId: seed.organizationId, teamId: seed.teamId, graph } })
        const revision = await tx.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph } })
        const installation = await tx.workflowInstallationV2.create({ data: { revisionId: revision.id } })
        const run = await tx.workflowRunV2.create({ data: { delegatedActorId: seed.editorId,
          taskId: f.task.id, installationId: installation.id, revisionId: revision.id,
          event: 'manual', cursor: {}, status: 'running' } })
        const unit = await tx.workUnit.create({ data: { workflowRunId: run.id, repository: writer.canonicalRepository!,
          workspace: 'fixture', branch: writer.branch!, generation: writer.generation } })
        await tx.devTicketWriter.update({ where: { id: f.sessionId }, data: { workUnitId: unit.id } })
        await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
          { ...f.ctx, prisma: tx as typeof f.ctx.prisma }, f.connect, f.routes), /workspace is not confirmed/)
        throw rollback
      }), error => error === rollback)

      // Cleanly idle ordinary writer behind unstarted cancelled runs: wait, publish and send succeed.
      const waited = await runDevThread('dev_thread_wait', { sessionId: f.sessionId, timeoutMs: 1 },
        f.ctx, f.connect, f.routes)
      assert.equal('runId' in waited ? waited.runId : null, original)

      const head = 'b'.repeat(40)
      const pub = await runDevThread('dev_thread_publish', { sessionId: f.sessionId, head },
        f.ctx, f.connect, f.routes, async () => async (method, path) => {
          if (method === 'GET' && path.includes('/pulls?')) return [{ number: 36,
            html_url: 'https://github.com/example/demo/pull/36', state: 'open', draft: true,
            head: { sha: head, ref: writer.branch! }, base: { ref: 'main', sha: 'c'.repeat(40) },
            body: `<!-- nessie-ticket ${f.task.id} writer ${f.sessionId} -->` }]
          if (method === 'GET' && path.includes('/branches/')) return { commit: { sha: head } }
          if (method === 'GET' && path.includes('/commits/')) return { sha: head, parents: [] }
          return {}
        })
      assert.equal('number' in pub ? pub.number : null, 36)

      const sent = await f.send('Rebase onto main and continue.')
      assert.ok('runId' in sent && sent.runId && sent.runId !== original)
      assert.equal((await readWriter(f.prisma, f.sessionId))?.lastRunId, sent.runId)
    })

  it('keeps coordinated sessions strict behind unstarted cancelled runs', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'backend')
    f.finish()
    f.remote.queued = randomUUID()
    f.remote.cancelled = true
    await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
      f.ctx, f.connect, f.routes), /workspace is not confirmed/)
  })
}
