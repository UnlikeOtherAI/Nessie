import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { createPgSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { allowsExternalTicketLaunch } from '@nessie/executor-manage'
import { isolatedTicketPayload, ticketIsolationBinding } from '../../../packages/executor-manage/src/dev-ticket-isolation.js'
import { sealAnswer } from '../../../executor/src/coding-session/answer-seal.js'
import { ticketWorkspaces } from '../../src/run/dev-ticket-workspace.js'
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
    'ticket-git-v1:' + JSON.stringify(ticketIsolationBinding(row)), { secret: 'client-a-credential' })
  const secretRef = await createPgSecretStore(prisma, 'fixture', { refPrefix: 'secret_mcp_' }).put({ accessToken: JSON.stringify(box) })
  const resolver = createPgSecretResolver(prisma, 'fixture')
  const create = { resolve: (ref: string) => resolver.resolve(ref), reviewer: false }
  const generation = randomUUID(), callbackId = randomUUID(), triggerId = randomUUID()
  try {
    assert.equal(await isolatedTicketPayload(prisma, binding, payload, create), payload)
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
    await prisma.agentTrigger.create({ data: { id: triggerId, agentId, type: 'webhook', targetChannelId: channelId,
      scopeProjectId: projectId, enabled: true, status: 'active', config: { repositorySource: {
        provider: 'github', host: row.host, repository: row.repository, repositoryId: row.repositoryId, projectId, teamId,
        generation, callbackId, pr: 1, ticketId: taskId, actor: 'fixture', base: 'main', head: 'a'.repeat(40),
        readable: ['reviews'], subscribed: ['reviews'], observed: [], testing: false, hookId: '1', proofHookId: '1',
        proof: 'proof', proofGeneration: generation, proofCallbackId: callbackId,
      } } } })
    assert.ok((await ticketWorkspaces(prisma)(scope)).some(r => r.environmentId === environmentId))
    await prisma.devTicketIsolation.create({ data: { ...row, secretRef } })
    assert.deepEqual(await ticketWorkspaces(prisma)(scope), [])
    assert.equal(await allowsExternalTicketLaunch(prisma, randomUUID(), environmentId), false)
    let sent = false
    await assert.rejects(runDevThread('dev_thread_start', fixtureStart(seed, taskId, environmentId),
      ctx, async () => { sent = true; throw new Error() }), /Ticket authority changed/)
    assert.equal(sent, false)
    const admitted = await isolatedTicketPayload(prisma, binding, payload, create)
    assert.ok(JSON.stringify(admitted).includes('nessie/' + taskId + '/' + work.id))
    assert.doesNotMatch(JSON.stringify(admitted), /client-a-credential|secret_mcp_/)
    assert.equal(await isolatedTicketPayload(prisma, binding, admitted), admitted)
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
  } finally {
    await prisma.devTicketIsolation.deleteMany({ where: { projectId } })
    await prisma.mcpOAuthSecret.deleteMany({ where: { ref: secretRef } })
    await prisma.agentTrigger.deleteMany({ where: { id: triggerId } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
    await prisma.executor.delete({ where: { id: machine.id } })
  }
}
