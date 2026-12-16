import assert from 'node:assert/strict'
import type { DevThreadLink, PrismaClient } from '@prisma/client'
import { ticketWriterFence } from '@nessie/executor-manage'
import { launchGrant } from '../../src/run/dev-ticket-writer.js'
import { digest } from '../../src/run/dev-ticket-workspace.js'
import { fixtureRoute } from './dev-ticket-writer.js'

export async function createWakeWriter(db: PrismaClient, seed: Parameters<typeof fixtureRoute>[0],
  link: DevThreadLink, workId: string, instanceId: string) {
  const fence = await ticketWriterFence(db, workId)
  assert.ok(fence)
  const machine = await db.executor.create({ data: { organizationId: seed.organizationId, pairingTeamId: seed.teamId,
    pairingOwnerUserId: seed.editorId, label: 'Wake', scopeKind: 'organization', status: 'online' } })
  await db.devEnvironment.update({ where: { id: link.environmentId }, data: { machineId: machine.id } })
  const route = fixtureRoute(seed, link.environmentId, machine.id)
  await db.devTicketWriter.create({ data: { ...fence, id: link.id, source: 't3', machineId: machine.id,
    requestKey: link.requestKey, sessionId: link.threadId, lastRunId: 'authorized',
    intent: { environmentId: link.environmentId, t3ProjectId: 'demo', instanceId, policy: digest(route),
      grant: await launchGrant(db, fence, instanceId) },
    turns: { create: [{ requestKey: link.requestKey, digest: 'fixture', runId: 'authorized', receipt: {} }] } } })
  return async () => [route]
}

import { randomUUID } from 'node:crypto'
import { DevT3Client } from '@nessie/mcp-manage'
import { changeEnvironment } from '../../../api/src/services/dev-environments.js'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import type { TicketHost } from '../../src/run/dev-ticket-host.js'
import { fixtureClaim, fixtureRead, fixtureStart } from './dev-ticket-writer.js'
import { newTask, ticketWorkToolContext } from './ticket-work-fixture.js'

export async function checkWithdrawnLaunch(parent: ReturnType<typeof ticketWorkToolContext>,
  seed: Parameters<typeof fixtureRoute>[0], environmentId: string) {
  const { prisma } = parent
  const { organizationId, teamId, projectId, agentId, triggerId, channelId } = seed
  const { instanceId } = await prisma.devEnvironment.findUniqueOrThrow({ where: { id: environmentId } })
  const taskId = (await newTask(prisma, seed)).id
  const thread = await prisma.thread.create({ data: { channelId, agentId } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId, projectId,
    agentId, threadId: thread.id, taskId, triggerId, status: 'active' } })
  const run = await prisma.run.create({ data: { threadId: thread.id, agentId, triggerId,
    ticketWorkId: work.id, status: 'running' } })
  const ctx = { ...parent, ...ticketWorkToolContext(prisma, seed, work),
    mcpSecrets: parent.mcpSecrets, executorCommandEncryptionSecret: 'dev-fixture' }
  ctx.run.id = run.id
  let launches = 0
  for (const lost of [false, true]) {
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: seed.editorId, label: 'Fixture', scopeKind: 'organization', status: 'online',
      lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 8 } } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
    const route = fixtureRoute(seed, environmentId, machine.id)
    const args = fixtureStart(seed, taskId, environmentId)
    const threadId = randomUUID()
    let id = ''
    const client = new DevT3Client(async (name, input) => {
      const facts = fixtureRead(name)
      if (facts) return { isError: false, content: [], structuredContent: facts }
      if (name === 't3_thread_interrupt') return { isError: false, content: [], structuredContent: {
        threadId, status: 'no_active_run', runId: null } }
      assert.equal(name, 't3_thread_launch')
      id = String(input.clientRequestId)
      launches++
      if (lost) throw new Error('Lost start response')
      return { isError: false, content: [], structuredContent: { threadId, projectId: 'demo',
        modelSelection: { instanceId: 'codex', model: 'wrong' }, status: null, runId: null } }
    }, async () => {})
    const routes = async () => [route]
    const connect = async () => ({ client, credentialDigest: 'first' })
    await assert.rejects(runDevThread('dev_thread_start', args, ctx, connect, routes, fixtureClaim),
      lost ? /unreachable/ : /exact model/)
    if (lost) {
      await prisma.$transaction(tx => changeEnvironment(tx, { organizationId, teamId, userId: seed.editorId,
        uoaMembershipVerified: true }, { action: 'delete', id: environmentId }))
      assert.ok((await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })).withdrawnAt)
      assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id } })).threadId, null)
    }
    const actions: string[] = []
    const supervisor: TicketHost = async request => {
      assert.equal(request.instanceId, instanceId)
      assert.equal(request.machineId, machine.id)
      assert.equal(request.requestKey, args.requestKey)
      assert.equal(request.clientRequestId, id)
      actions.push(request.action)
      if (request.action === 'lookup') return { binding: digest(request), result: { threadId } }
      assert.ok(request.action === 'fence' && request.threadId === threadId)
      return { binding: digest(request), result: { threadId, stopped: true, noWork: !lost,
        replayBlocked: true, queueDisabled: true, writesRevoked: true } }
    }
    await reconcileWithdrawnWriter(prisma, id, ctx.mcpSecrets!.resolver, connect, routes, supervisor)
    const row = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })
    assert.ok(row.releasedAt)
    assert.equal(row.noWork, !lost)
    assert.equal(row.sessionId, threadId)
    assert.deepEqual(actions, lost ? ['lookup', 'fence'] : ['fence'])
  }
  assert.equal(launches, 2)
}
