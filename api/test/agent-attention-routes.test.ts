import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createAccountsHarness } from './accounts-harness.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerAgentAttentionRoutes } from '../src/routes/agent-attention.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * About's "Needs attention" in one read: a suspended mailbox, stopped
 * schedules (an organisation owner or admin's only) and failed runs, each
 * decided as its own read decides it.
 */
databaseTest('one attention read answers the mailbox, stopped schedules and failed runs, each by its own gate', async t => {
  const prisma = new PrismaClient()
  const helpers = createRequestHelpers(prisma)
  const h = await createAccountsHarness(prisma, (app, deps) => {
    registerAgentAttentionRoutes(app, { ...deps,
      createAgentVisibilityScope: helpers.createAgentVisibilityScope,
      isAgentAccessibleToActor: helpers.isAgentAccessibleToActor,
      resolveAgentTriggerHolder: helpers.resolveAgentTriggerHolder,
    })
  })
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const agentId = h.ids.agentShared
  await prisma.agentBinding.create({ data: { agentId, channelId: h.ids.channel } })
  const thread = await prisma.thread.create({ data: { channelId: h.ids.channel } })
  const read = () => h.app.inject({ method: 'GET', url: `/api/agents/${agentId}/attention` })

  h.as('admin')
  const quiet = await read()
  assert.equal(quiet.statusCode, 200, quiet.body)
  assert.deepEqual(quiet.json().data, { mailboxSuspended: null, stoppedSchedules: 0, failedRuns: 0 })

  const trigger = (name: string, status: 'active' | 'error' | 'needs_reauthorization') => prisma.agentTrigger.create({
    data: { agentId, name, status, targetChannelId: h.ids.channel, targetThreadId: thread.id, type: 'scheduled',
      config: { cron: '0 9 * * 1-5' }, nextRunAt: new Date('2099-01-01T09:00:00.000Z') },
  })
  const failing = await trigger('Morning sweep', 'error')
  await trigger('Inbox check', 'needs_reauthorization')
  await trigger('Weekly report', 'active')
  for (const outcome of ['failed', 'failed', 'completed'] as const) {
    const delivery = await prisma.agentTriggerDelivery.create({ data: { triggerId: failing.id } })
    const run = await prisma.run.create({ data: { agentId, finishedAt: new Date(), status: outcome,
      threadId: thread.id, triggerDeliveryId: delivery.id } })
    // A failure is reported by its task's run.failed event, as the worker writes it.
    const task = await prisma.task.create({ data: { organizationId: h.ids.organizationId, agentId,
      runId: run.id, title: 'Morning sweep' } })
    if (outcome === 'failed') {
      await prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'run.failed',
        payload: { message: 'The sweep timed out.' } } })
    }
  }
  // The mailbox is read by a member of the agent's team.
  await prisma.teamMember.create({ data: { teamId: h.ids.team, userId: h.ids.users.admin } })
  await prisma.agentMailbox.create({ data: { organizationId: h.ids.organizationId, agentId, teamId: h.ids.team,
    channelId: h.ids.channel, address: `${randomUUID()}@example.test`, status: 'suspended',
    statusReason: 'too many bounced messages' } })

  const loud = await read()
  assert.equal(loud.statusCode, 200, loud.body)
  assert.deepEqual(loud.json().data, {
    mailboxSuspended: { reason: 'too many bounced messages' }, stoppedSchedules: 2, failedRuns: 2,
  })

  // A member who can reach the agent is not told about its schedules.
  h.as('member')
  const member = await read()
  assert.equal(member.statusCode, 200, member.body)
  assert.equal(member.json().data.stoppedSchedules, null, 'stopped schedules stay an owner or admin\'s')
  assert.equal(member.json().data.failedRuns, 2)

  // An agent the reader cannot reach is missing, as every per-agent read answers.
  const foreign = await h.app.inject({ method: 'GET', url: `/api/agents/${randomUUID()}/attention` })
  assert.equal(foreign.statusCode, 404, foreign.body)
})
