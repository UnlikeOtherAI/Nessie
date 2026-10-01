import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { enqueueQueueJob } from '@nessie/db'

import { readOriginalMcpExecution, recheckOriginalMcpExecution,
  type OriginalMcpExecution } from '../src/original-mcp-execution.js'
import { dispatchQueue } from '../src/worker-dispatch-state.js'
import { currentTeamAuthority } from '../src/team-authority-context.js'
import { withQueueTeamFixture } from './helpers/queue-team-fixture.js'

test('MCP execution uses only its original claimed job and live canonical parents in restricted PostgreSQL', async (t) => {
  await withQueueTeamFixture(async (f) => {
    const own = f.products[0]!, sibling = f.products[1]!
    const executorToken = randomUUID()
    const task = await f.run(async () => {
      await f.db.run.update({ where: { id: own.execution.id }, data: { status: 'running', executorToken } })
      await f.db.channelMember.create({ data: { channelId: own.channel.id, userId: f.human.id } })
      await f.db.projectMember.create({ data: { projectId: own.project.id, userId: f.human.id } })
      await f.db.agentBinding.create({ data: { agentId: own.agent.id, channelId: own.channel.id } })
      return f.db.task.create({ data: { organizationId: f.organization.id, teamId: own.teamId,
        isolationState: 'active', runId: own.execution.id, agentId: own.agent.id, projectId: own.project.id } })
    })
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: f.human.id, roles: ['owner'] },
      tenant: { organizationId: f.organization.id, teamId: own.teamId, projectId: own.project.id },
      actionContext: { requestId: randomUUID() },
    })
    const payload = RunExecuteJobPayloadSchema.parse({ actorContext: actor, agentId: own.agent.id,
      messageId: own.message.id, runId: own.execution.id, taskId: task.id, threadId: own.thread.id })
    const jobId = await f.seedPendingJob('run.execute', payload)
    const runtime = await f.createDispatch()
    const queue = dispatchQueue(runtime)
    let context: OriginalMcpExecution | undefined
    try {
      await t.test('an interactive frame and a forged opaque object cannot mint execution authority', async () => {
        await assert.rejects(() => f.run(() => readOriginalMcpExecution()))
        await assert.rejects(() => recheckOriginalMcpExecution(Object.freeze({}) as OriginalMcpExecution))
      })
      const claim = await queue.claim('run.execute', 60, f.scopedPool)
      assert.ok(claim, 'The owned original execution must be claimed.')
      assert.equal(claim.job.id, jobId, 'The dedicated fixture must claim only its known execution.')
      await t.test('the original claim derives a frozen canonical projection without receipt or payload', async () => {
        await claim.authority.runWithFreshClaimAuthority(async () => {
          context = await readOriginalMcpExecution()
          assert.ok(Object.isFrozen(context))
          assert.deepEqual(Object.keys(context), [])
          const parents = await recheckOriginalMcpExecution(context)
          assert.ok(Object.isFrozen(parents))
          assert.deepEqual(parents, { organizationId: f.organization.id, teamId: own.teamId,
            userId: f.human.id, agentId: own.agent.id, channelId: own.channel.id, projectId: own.project.id,
            runId: own.execution.id, taskId: task.id, threadId: own.thread.id, triggerId: null })
          await assert.rejects(() => recheckOriginalMcpExecution({ ...context! } as OriginalMcpExecution))
          assert.equal(await f.db.run.findUnique({ where: { id: sibling.execution.id } }), null)
        })
      })
      await t.test('a fresh wrapper of the same receipt rechecks the captured original proof', async () => {
        assert.ok(context)
        await claim.authority.runWithFreshClaimAuthority(async () => {
          assert.equal((await recheckOriginalMcpExecution(context!)).taskId, task.id)
        })
      })
      await t.test('an expired ambient admission refreshes its same original live receipt after a slow provider', async () => {
        await claim.authority.runWithFreshClaimAuthority(async () => {
          const original = currentTeamAuthority()!
          const prepared = await readOriginalMcpExecution()
          await delay(16_000)
          assert.equal(await queue.renew(claim.job, 60), true)
          await delay(16_000)
          assert.equal(await queue.renew(claim.job, 60), true)
          assert.ok(original.scope.expiresAt < Date.now())
          assert.equal(currentTeamAuthority(), original, 'The continuation must retain its original wrapper.')
          assert.equal((await recheckOriginalMcpExecution(prepared)).runId, own.execution.id)
          assert.equal(currentTeamAuthority(), original, 'The private refresh cannot replace ambient authority.')
        })
      })
      await t.test('a live member may execute in its public Team channel and public project without joining', async () => {
        await f.offlineFixture.organizationMember.update({ where: { organizationId_userId: {
          organizationId: f.organization.id, userId: f.human.id,
        } }, data: { role: 'member' } })
        await f.run(async () => {
          await f.db.channelMember.deleteMany({ where: { channelId: own.channel.id, userId: f.human.id } })
          await f.db.projectMember.deleteMany({ where: { projectId: own.project.id, userId: f.human.id } })
        })
        await claim.authority.runWithFreshClaimAuthority(async () => {
          context = await readOriginalMcpExecution()
          assert.equal((await recheckOriginalMcpExecution(context)).channelId, own.channel.id)
        })
      })
      await t.test('protected content follows live organisation admin parity; direct messages retain participation', async () => {
        const role = (value: 'admin' | 'owner' | 'member') => f.offlineFixture.organizationMember.update({
          where: { organizationId_userId: { organizationId: f.organization.id, userId: f.human.id } },
          data: { role: value },
        })
        try {
          await f.offlineFixture.project.update({ where: { id: own.project.id }, data: { visibility: 'protected' } })
          await claim.authority.runWithFreshClaimAuthority(async () => {
            await assert.rejects(() => readOriginalMcpExecution())
          })
          for (const administrator of ['admin', 'owner'] as const) {
            await role(administrator)
            await claim.authority.runWithFreshClaimAuthority(async () => {
              context = await readOriginalMcpExecution()
              assert.equal((await recheckOriginalMcpExecution(context)).projectId, own.project.id)
            })
          }
          await f.offlineFixture.project.update({ where: { id: own.project.id }, data: { visibility: 'public' } })
          await f.offlineFixture.channel.update({ where: { id: own.channel.id }, data: { visibility: 'protected' } })
          await role('member')
          await claim.authority.runWithFreshClaimAuthority(async () => {
            await assert.rejects(() => readOriginalMcpExecution())
          })
          await role('admin')
          await claim.authority.runWithFreshClaimAuthority(async () => { context = await readOriginalMcpExecution() })
          await f.offlineFixture.channel.update({ where: { id: own.channel.id },
            data: { type: 'dm', visibility: 'private' } })
          await claim.authority.runWithFreshClaimAuthority(async () => {
            await assert.rejects(() => recheckOriginalMcpExecution(context!))
            await assert.rejects(() => readOriginalMcpExecution())
          })
          await f.run(() => f.db.channelMember.create({ data: { channelId: own.channel.id, userId: f.human.id } }))
          await claim.authority.runWithFreshClaimAuthority(async () => {
            context = await readOriginalMcpExecution()
            assert.equal((await recheckOriginalMcpExecution(context)).channelId, own.channel.id)
          })
        } finally {
          await role('admin')
          await f.offlineFixture.project.update({ where: { id: own.project.id }, data: { visibility: 'public' } })
          await f.offlineFixture.channel.update({ where: { id: own.channel.id }, data: { type: 'standard', visibility: 'public' } })
          await f.run(() => f.db.projectMember.create({ data: { projectId: own.project.id, userId: f.human.id } }))
        }
      })
      await t.test('a sibling Team or a new source cannot adopt the original context', async () => {
        assert.ok(context)
        const otherTask = await f.runTeam(1, async () => {
          await f.db.run.update({ where: { id: sibling.execution.id },
            data: { status: 'running', executorToken: randomUUID() } })
          await f.db.channelMember.create({ data: { channelId: sibling.channel.id, userId: f.human.id } })
          await f.db.projectMember.create({ data: { projectId: sibling.project.id, userId: f.human.id } })
          await f.db.agentBinding.create({ data: { agentId: sibling.agent.id, channelId: sibling.channel.id } })
          return f.db.task.create({ data: { organizationId: f.organization.id, teamId: sibling.teamId,
            isolationState: 'active', runId: sibling.execution.id, agentId: sibling.agent.id, projectId: sibling.project.id } })
        })
        const otherPayload = RunExecuteJobPayloadSchema.parse({ ...payload, taskId: otherTask.id,
          runId: sibling.execution.id, agentId: sibling.agent.id, threadId: sibling.thread.id,
          messageId: sibling.message.id, actorContext: { ...actor,
            tenant: { organizationId: f.organization.id, teamId: sibling.teamId, projectId: sibling.project.id } } })
        await f.runTeam(1, () => enqueueQueueJob(f.db, { topic: 'run.execute', payload: otherPayload }))
        const other = await queue.claim('run.execute', 60, f.scopedPool)
        assert.ok(other)
        assert.equal(other.job.teamId, sibling.teamId)
        await other.authority.runWithFreshClaimAuthority(async () => {
          const ownSibling = await readOriginalMcpExecution()
          assert.equal((await recheckOriginalMcpExecution(ownSibling)).channelId, sibling.channel.id)
          await assert.rejects(() => recheckOriginalMcpExecution(context!))
        })
        assert.equal(await queue.settle(other.job, 'done'), true)
        await claim.authority.runWithFreshClaimAuthority(async () => { context = await readOriginalMcpExecution() })
      })
      await t.test('retiring a live channel binding denies and permanently retires the captured context', async () => {
        assert.ok(context)
        await f.run(() => f.db.agentBinding.deleteMany({ where: { agentId: own.agent.id, channelId: own.channel.id } }))
        await claim.authority.runWithFreshClaimAuthority(async () => {
          await assert.rejects(() => recheckOriginalMcpExecution(context!))
        })
        await f.run(() => f.db.agentBinding.create({ data: { agentId: own.agent.id, channelId: own.channel.id } }))
        await claim.authority.runWithFreshClaimAuthority(async () => {
          await assert.rejects(() => recheckOriginalMcpExecution(context!))
          context = await readOriginalMcpExecution()
        })
      })
      await t.test('a successor executor token cannot reuse prepared MCP execution', async () => {
        await f.run(() => f.db.run.update({ where: { id: own.execution.id }, data: { executorToken: randomUUID() } }))
        await claim.authority.runWithFreshClaimAuthority(async () => {
          await assert.rejects(() => recheckOriginalMcpExecution(context!))
          context = await readOriginalMcpExecution()
        })
      })
      await t.test('revoking the captured human prevents a late provider continuation and settlement', async () => {
        await claim.authority.runWithFreshClaimAuthority(async () => {
          const original = currentTeamAuthority()!
          const prepared = await readOriginalMcpExecution()
          await delay(16_000)
          assert.equal(await queue.renew(claim.job, 60), true)
          await delay(16_000)
          assert.ok(original.scope.expiresAt < Date.now())
          await f.revokeOriginalSession()
          await assert.rejects(() => recheckOriginalMcpExecution(prepared))
        })
        await assert.rejects(() => claim.authority.runWithFreshClaimAuthority(() =>
          recheckOriginalMcpExecution(context!)))
        await assert.rejects(() => queue.settle(claim.job, 'done'))
      })
    } finally {
      await f.offlineFixture.task.deleteMany({ where: { organizationId: f.organization.id } })
    }
  })
})
