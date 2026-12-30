import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { workflowStarter } from '@nessie/schemas'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import { coordinationFixture } from './dev-ticket-coordination-fixture.js'
import type { seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

type Parent = ReturnType<typeof ticketWorkToolContext>
type TicketWorkSeed = Awaited<ReturnType<typeof seedTicketWork>>

export function registerCancelledQueueTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('confirms open publish, wait and send behind unstarted cancelled runs while failing closed on unsafe states',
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
      const writer = (await readWriter(f.prisma, f.sessionId))!
      const rawWriter = await f.prisma.devTicketWriter.findUniqueOrThrow({ where: { id: f.sessionId } })
      await assert.rejects(f.prisma.$transaction(async tx => {
        const graph = JSON.parse(JSON.stringify(workflowStarter('Blank')))
        const definition = await tx.workflowDefinition.create({ data: { name: 'Cancelled queue confirm',
          organizationId: seed.organizationId, teamId: seed.teamId, graph } })
        const revision = await tx.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph } })
        const installation = await tx.workflowInstallationV2.create({ data: { revisionId: revision.id } })
        const run = await tx.workflowRunV2.create({ data: { delegatedActorId: seed.editorId,
          taskId: f.task.id, installationId: installation.id, revisionId: revision.id,
          event: 'manual', cursor: {}, status: 'running' } })
        const unit = await tx.workUnit.create({ data: { workflowRunId: run.id,
          repository: rawWriter.canonicalRepository!, workspace: 'fixture', branch: writer.branch,
          generation: writer.generation } })
        await tx.devTicketWriter.update({ where: { id: f.sessionId }, data: { workUnitId: unit.id } })
        const txPrisma = new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === '$transaction') return (fn: (client: typeof tx) => unknown) => fn(tx)
            return Reflect.get(target, prop, receiver)
          },
        }) as unknown as typeof f.ctx.prisma
        await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
          { ...f.ctx, prisma: txPrisma }, f.connect, f.routes), /workspace is not confirmed/)
        throw rollback
      }), error => error === rollback)

      // Merged recovery stays strict behind a cancelled queue.
      const head = 'b'.repeat(40)
      await assert.rejects(runDevThread('dev_thread_publish', {
        sessionId: f.sessionId, head, merged: true, pullRequestUrl: 'https://forge.example/demo/app/pulls/7',
      }, { ...f.ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start', 'dev_thread_publish']) },
      f.connect, f.routes), /Confirm the idle ticket session/)

      // Cleanly idle ordinary writer behind unstarted cancelled runs: wait, open publish and send succeed.
      const waited = await runDevThread('dev_thread_wait', { sessionId: f.sessionId, timeoutMs: 1 },
        f.ctx, f.connect, f.routes)
      assert.equal('runId' in waited ? waited.runId : null, original)

      const repo = { id: 987, full_name: 'demo/app' }
      const pub = await runDevThread('dev_thread_publish', { sessionId: f.sessionId, head },
        f.ctx, f.connect, f.routes, async () => async (path: string) => {
          if (path === '/user') return { login: 'ticket-bot' }
          if (path === '/repos/demo/app') return repo
          if (path === '/repos/demo/app/branches/' + writer.branch) {
            return { name: writer.branch, commit: { id: head } }
          }
          if (path === '/repos/demo/app/pulls/main/' + writer.branch) {
            return { number: 7, head: { ref: writer.branch, repo } }
          }
          assert.equal(path, '/repos/demo/app/pulls/7')
          return { number: 7, html_url: 'https://forge.example/demo/app/pulls/7', user: { login: 'ticket-bot' },
            body: pullRequestMarker(writer), state: 'open', base: { repo, ref: 'main' },
            head: { repo, ref: writer.branch, sha: head } }
        })
      assert.equal('number' in pub ? pub.number : null, 7)

      const sent = await f.send('Rebase onto main and continue.')
      assert.ok('runId' in sent && sent.runId && sent.runId !== original)
      assert.equal((await readWriter(f.prisma, f.sessionId))?.lastRunId, sent.runId)
    })

  it('keeps coordinated sessions strict behind unstarted cancelled runs', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'backend')
    const architect = await f.assign('architect')
    const tester = await f.assign('tester')
    await architect.finish('Reviewed design')
    await tester.finish('Acceptance criteria')
    await f.release(architect.item.id)
    await f.release(tester.item.id)
    await f.check()
    const launched = await readWriter(f.prisma, f.sessionId)
    assert.ok(launched?.lastRunId && launched.lastRunId === f.remote.latest)
    f.finish()
    f.remote.queued = randomUUID()
    f.remote.cancelled = true
    await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
      f.ctx, f.connect, f.routes), /workspace is not confirmed/)
  })
}
