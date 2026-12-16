import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { createPgSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { ticketCredentialContext } from '../../../executor/src/coding-session/ticket-credential.js'
import { requireUnisolatedLaunch }
  from '../../../packages/executor-manage/src/t3-session/authorization/ticket-isolation.js'
import { allowsExternalTicketLaunch, requireIsolationDrain } from '@nessie/executor-manage'
import { isolatedTicketPayload, ticketIsolationBinding } from '../../../packages/executor-manage/src/dev-ticket-isolation.js'
import { sealAnswer } from '../../../executor/src/coding-session/answer-seal.js'
import { ticketWorkspaces } from '../../src/run/dev-ticket-workspace.js'
import { nativeWriter } from '../../../packages/executor-manage/src/dev-ticket-writer.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { devReadinessEnvironments } from '../../src/run/dev-thread-authority.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { fixtureStart } from './dev-ticket-writer.js'
import type { seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

export async function checkTicketIsolation(seed: Awaited<ReturnType<typeof seedTicketWork>>,
  ctx: ReturnType<typeof ticketWorkToolContext>, taskId: string, environmentId: string) {
  const { prisma } = ctx
  const { organizationId, teamId, projectId, agentId, channelId } = seed
  const scope = { organizationId, teamId, projectId }
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId, projectId } })
  const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
    pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'Client A' } })
  const configDigest = 'sha256:' + 'a'.repeat(64)
  const binding = { ticketWorkId: work.id, executorId: machine.id, operationKey: 'mcp.call',
    capabilityRevision: { descriptor: { codingSessions: { serverName: 'coding-sessions', agents: ['codex'],
      configDigest, permissionMode: { codex: 'default' }, allowedToolCount: 0, rootNames: ['acme'], environmentNames: [] } } } }
  const args = { server: 'coding-sessions', tool: 'session_start', arguments: { agent: 'codex', root: 'acme' } }
  const payload = { args }
  const row = { ...scope, machineId: machine.id, environmentId, revision: randomUUID(), root: 'acme',
    configDigest, host: 'github.com', repository: 'fixture/client', repositoryId: '14752', kind: 'github', login: 'fixture' }
  const pair = generateKeyPairSync('x25519')
  const box = sealAnswer(pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    ticketCredentialContext(ticketIsolationBinding(row)), { secret: 'client-a-credential' })
  const secretRef = await createPgSecretStore(prisma, 'fixture', { refPrefix: 'secret_mcp_' }).put({ accessToken: JSON.stringify(box) })
  const sibling = randomUUID(), sessionId = randomUUID(), writerId = randomUUID()
  const resolver = createPgSecretResolver(prisma, 'fixture')
  const create = { resolve: (ref: string) => resolver.resolve(ref), reviewer: false }
  const generation = randomUUID(), callbackId = randomUUID()
  const triggerId = randomUUID(), retired = randomUUID()
  try {
    assert.equal(await isolatedTicketPayload(prisma, binding, payload, create), payload)
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
    const source = {
      provider: 'github', host: row.host, repository: row.repository, repositoryId: row.repositoryId, projectId, teamId,
      generation, callbackId, pr: 1, ticketId: taskId, actor: 'fixture', base: 'main', head: 'a'.repeat(40),
      readable: ['reviews'], subscribed: ['reviews'], observed: [], testing: false, hookId: '1', proofHookId: '1',
      proof: 'proof', proofGeneration: generation, proofCallbackId: callbackId,
    }
    await prisma.agentTrigger.create({ data: { id: triggerId, agentId, type: 'webhook', targetChannelId: channelId,
      scopeProjectId: projectId, enabled: true, status: 'active', config: { repositorySource: source } } })
    assert.ok((await ticketWorkspaces(prisma)(scope)).some(r => r.environmentId === environmentId))
    const provision = (change = {}) => prisma.$transaction(tx => requireIsolationDrain(tx, { ...row, ...change }))
    await assert.rejects(provision())
    const revision = await prisma.executorCapabilityRevision.create({ data: { executorId: machine.id, revision: 1,
      descriptor: binding.capabilityRevision.descriptor, signature: 'fixture', localPolicyDigest: configDigest } })
    await assert.rejects(provision({ root: 'unreviewed' }))
    await assert.rejects(provision({ configDigest: 'sha256:' + 'b'.repeat(64) }))
    await prisma.executorHostSession.create({ data: { executorId: machine.id, sessionId, ownerKey: 'fixture',
      title: 'review', agent: 'codex', root: 'acme', status: 'working',
      reportedAt: new Date(), requestedUntil: new Date() } })
    await assert.rejects(provision())
    await prisma.executorHostSession.deleteMany({ where: { executorId: machine.id } })
    await prisma.devEnvironment.create({ data: { id: sibling, organizationId, teamId, machineId: machine.id } })
    const route = { executorId: machine.id, environmentId: 'opaque:' + randomUUID() }
    await prisma.executorT3Environment.create({ data: route })
    const checkLaunch = () => prisma.$transaction(tx => requireUnisolatedLaunch(tx, route, []))
    await checkLaunch()
    await provision()
    await prisma.devTicketIsolation.create({ data: { ...row, secretRef } })
    await assert.rejects(checkLaunch(), /T3_ENVIRONMENT_SCOPE_DENIED/)
    const rollback = new Error('rollback fixture')
    await assert.rejects(prisma.$transaction(async tx => {
      const other = await tx.executor.create({ data: { organizationId, pairingTeamId: teamId,
        pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'other' } })
      const clean = { executorId: other.id, environmentId: randomUUID() }
      await tx.executorT3Environment.create({ data: clean })
      await tx.executorT3Environment.create({ data: { ...clean, environmentId: sibling } })
      await requireUnisolatedLaunch(tx, clean, [])
      const denied = { code: 'T3_ENVIRONMENT_SCOPE_DENIED' }
      await assert.rejects(requireUnisolatedLaunch(tx, { ...clean, environmentId: sibling }, []), denied)
      await assert.rejects(requireUnisolatedLaunch(tx, clean, [], ctx.run.id), denied)
      const target = { kind: 'project' as const, id: projectId, scope: 'existing' as const }
      await assert.rejects(requireUnisolatedLaunch(tx, clean, [target]), denied)
      const remoteProjectId = randomUUID()
      await tx.devTicketWriter.create({ data: { ...scope, projectId: randomUUID(), teamId: randomUUID(),
        taskId, workId: work.id, agentId, source: 't3', requestKey: randomUUID(), id: writerId,
        assignmentRevision: 0, generation: 0, intent: { t3ProjectId: remoteProjectId, repository: {
          host: row.host, repositoryId: row.repositoryId,
        } } } })
      await assert.rejects(requireUnisolatedLaunch(tx, clean, [], undefined, { projectId: remoteProjectId }), denied)
      throw rollback
    }), error => error === rollback)
    assert.equal(await allowsExternalTicketLaunch(prisma, randomUUID(), sibling), false)
    assert.equal(await allowsExternalTicketLaunch(prisma, randomUUID(), undefined, randomUUID(), row), false)
    for (const agent of ['terminal', 'claude', 'codex']) {
      const other = { ...binding, ticketWorkId: null }
      const p = { args: { ...args, arguments: { agent, root: 'terminal' } } }
      await assert.rejects(isolatedTicketPayload(prisma, other, p, create))
      await assert.rejects(isolatedTicketPayload(prisma, other, p))
    }
    assert.deepEqual(await ticketWorkspaces(prisma)(scope), [])
    assert.equal(await allowsExternalTicketLaunch(prisma, randomUUID(), environmentId), false)
    let sent = false
    await runDevMachines({ ...ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start']) },
      async () => { sent = true; throw new Error() })
    assert.equal(sent, false)
    const setup = await devReadinessEnvironments(ctx, {
      ...scope, member: { userId: seed.editorId },
    } as unknown as Parameters<typeof devReadinessEnvironments>[1], new AbortController().signal)
    assert.deepEqual(setup.environments, [])
    await assert.rejects(runDevThread('dev_thread_start', fixtureStart(seed, taskId, environmentId),
      ctx, async () => { sent = true; throw new Error() }), /Ticket authority changed/)
    assert.equal(sent, false)
    const admitted = await isolatedTicketPayload(prisma, binding, payload, create)
    assert.ok(JSON.stringify(admitted).includes('nessie/' + taskId + '/' + work.id))
    assert.doesNotMatch(JSON.stringify(admitted), /client-a-credential|secret_mcp_/)
    assert.equal(await isolatedTicketPayload(prisma, binding, admitted), admitted)
    await assert.rejects(isolatedTicketPayload(prisma, { ...binding, ticketWorkId: null }, admitted))
    const txCreated = await prisma.$transaction(tx => isolatedTicketPayload(tx, binding, payload, {
      reviewer: false, resolve: ref => createPgSecretResolver(tx, 'fixture').resolve(ref),
    }))
    assert.deepEqual(txCreated, admitted)
    await assert.rejects(prisma.$transaction(async tx => {
      const runId = ctx.run.id
      const { id: bindingId } = await tx.executorBinding.create({ data: { runId, executorId: machine.id,
        ticketWorkId: work.id, capabilityRevisionId: revision.id, operationKey: 'mcp.call',
        authorizationRevision: 1, fence: 1n, candidateHandleDigest: 'fixture' } })
      const call = await tx.toolCall.create({ data: { runId, agentId, executorBindingId: bindingId,
        toolName: 'coding_session_start', inputSummary: '', startedAt: new Date() } })
      const queue = await tx.queueJob.create({ data: { topic: 'executor.command', payload: {} } })
      const command = await tx.executorCommand.create({ data: { bindingId, toolCallId: call.id,
        queueJobId: queue.id, state: 'leased', argumentDigest: 'fixture' } })
      await assert.rejects(requireIsolationDrain(tx, row), /Ticket coding access/)
      await tx.executorCommand.update({ where: { id: command.id }, data: { state: 'result_acknowledged',
        ticketStartRole: 'reviewer', ticketReviewerFence: { sessionId } } })
      await assert.rejects(requireIsolationDrain(tx, row), /Ticket coding access/)
      await tx.executorCommand.update({ where: { id: command.id }, data: { ticketStartRole: 'implementer' } })
      const start = (input: unknown) => nativeWriter(tx, work.id, machine.id, command.id, input)
      const original = (admitted.args as { arguments: { ticketIsolation: object } }).arguments
      assert.equal(await start(args.arguments), false)
      assert.equal(await start({ ...original, ticketIsolation: { ...original.ticketIsolation, root: 'other' } }), false)
      assert.equal(await start(original), true)
      const writer = await tx.devTicketWriter.findUniqueOrThrow({ where: { id: command.id } })
      assert.doesNotMatch(JSON.stringify(writer.intent), /box|secret_mcp_/)
      const receipt = writer.intent as { repository: { repositoryId: string } }
      assert.equal(receipt.repository.repositoryId, row.repositoryId)
      throw rollback
    }), error => error === rollback)
    await prisma.agentTrigger.create({ data: { id: retired, type: 'webhook', agentId, targetChannelId: channelId,
      scopeProjectId: projectId, enabled: false, retiredAt: new Date(), config: { repositorySource: {
        ...source, repositoryId: '999', teamId: randomUUID(),
      } } } })
    await assert.rejects(isolatedTicketPayload(prisma, binding, payload, create))
    await assert.rejects(isolatedTicketPayload(prisma, binding, admitted))
    await prisma.agentTrigger.delete({ where: { id: retired } })
    await prisma.agentTicketWork.update({ where: { id: work.id },
      data: { deliveryReceipt: { repository: { repositoryId: 54321 } } } })
    await assert.rejects(isolatedTicketPayload(prisma, binding, payload, create))
    await assert.rejects(isolatedTicketPayload(prisma, binding, admitted))
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: {} } })
    await assert.rejects(isolatedTicketPayload(prisma, binding, payload))
    await assert.rejects(isolatedTicketPayload(prisma, { ...binding, executorId: randomUUID() }, payload, create))
    for (const input of [{ root: 'other' }, { path: '../other' }, { agent: 'terminal' }, { ticketIsolation: {} }]) {
      await assert.rejects(isolatedTicketPayload(prisma, binding,
        { args: { ...args, arguments: { ...args.arguments, ...input } } }, create))
    }
    for (const data of [{ repository: 'fixture/other' }, { environmentId: randomUUID() }, { secretRef: null }]) {
      await prisma.devTicketIsolation.update({ where: { projectId }, data })
      await assert.rejects(isolatedTicketPayload(prisma, binding, admitted))
      await assert.rejects(isolatedTicketPayload(prisma, binding, payload, create))
      await prisma.devTicketIsolation.update({ where: { projectId }, data: { ...row, secretRef } })
    }
    await prisma.devTicketWriter.create({ data: { ...scope, id: writerId, taskId, workId: work.id, agentId,
      machineId: machine.id, source: 'native', requestKey: randomUUID(), assignmentRevision: 0, generation: 0,
      sessionId, intent: { isolationRevision: row.revision } } })
    await assert.rejects(provision())
    const followups = ['session_send', 'session_status', 'session_question_answer', 'session_question_status']
      .map(tool => ({ args: { ...args, tool, arguments: { sessionId } } }))
    for (const p of followups) assert.equal(await isolatedTicketPayload(prisma, binding, p), p)
    await prisma.mcpOAuthSecret.delete({ where: { ref: secretRef } })
    for (const p of followups) await assert.rejects(isolatedTicketPayload(prisma, binding, p))
  } finally {
    await prisma.devTicketWriter.deleteMany({ where: { id: writerId } })
    await prisma.devEnvironment.deleteMany({ where: { id: sibling } })
    await prisma.devTicketIsolation.deleteMany({ where: { projectId } })
    await prisma.mcpOAuthSecret.deleteMany({ where: { ref: secretRef } })
    await prisma.agentTrigger.deleteMany({ where: { id: { in: [triggerId, retired] } } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
    await prisma.executor.delete({ where: { id: machine.id } })
  }
}
