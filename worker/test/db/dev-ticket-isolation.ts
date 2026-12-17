import { checkImportedIdentity } from './ticket-imported-identity.js'
import { checkCancelledLaunch, checkLaunchEvidence } from './ticket-launch-evidence.js'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

export const isolationScenarios = [
  'broker scope and enrollment drain', 'import provenance', 'enrollment lock order',
  'ticket launch and Computer delivery', 'delivery lock order', 'native repository aliases',
  'computer-less aliases across teams', 'cancellation before and after offer',
  'imported GitHub repository reservation', 'GitHub identity recovery on refresh',
  'team boundaries', 'legacy launch evidence', 'queued launch evidence', 'workspace aliases',
]

export async function checkTicketIsolation(seed: Awaited<ReturnType<typeof seedTicketWork>>,
  ctx: ReturnType<typeof ticketWorkToolContext>, taskId: string, environmentId: string, scenario: string) {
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
    if (scenario === 'enrollment lock order' || scenario === 'delivery lock order') {
      const delivery = scenario === 'delivery lock order'
      let attempt: Promise<void> | undefined
      await prisma.$transaction(async holder => {
        const [owner] = delivery ? await holder.$queryRaw<{ pid: number }[]>
          `SELECT pg_backend_pid() AS pid FROM tasks WHERE id=${taskId}::uuid FOR UPDATE`
          : await holder.$queryRaw<{ pid: number }[]>
          `SELECT pg_backend_pid() AS pid FROM dev_environments WHERE id=${environmentId}::uuid FOR UPDATE`
        let ready!: (pid: number) => void
        const waiting = new Promise<number>(resolve => { ready = resolve })
        attempt = prisma.$transaction(async tx => {
          const [client] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
          ready(client!.pid)
          if (delivery) await isolatedTicketPayload(tx, binding, payload)
          else await requireIsolationDrain(tx, row)
        })
        const pid = await waiting
        const until = Date.now() + 1200
        for (;;) {
          const [blocked] = await holder.$queryRaw<{ waiting: boolean }[]>
            `SELECT ${owner!.pid}::int = ANY(pg_blocking_pids(${pid}::int)) AS waiting`
          if (blocked?.waiting) break
          assert.ok(Date.now() < until, 'provisioner did not wait for Dev admission')
        }
        if (delivery) {
          await holder.$queryRaw`SELECT id FROM projects WHERE id=${projectId}::uuid FOR UPDATE NOWAIT`
          await holder.task.update({ where: { id: taskId }, data: { updatedAt: new Date() } })
          return
        }
        await holder.$queryRaw`SELECT id FROM executors WHERE id=${machine.id}::uuid FOR NO KEY UPDATE NOWAIT`
      })
      await attempt
      return
    }
    const rollback = new Error('rollback fixture')
    if (scenario === 'cancellation before and after offer') {
      await checkCancelledLaunch(prisma, row, seed.editorId)
      return
    }
    if (scenario === 'imported GitHub repository reservation' || scenario === 'GitHub identity recovery on refresh') {
      await assert.rejects(prisma.$transaction(async tx => {
        await checkImportedIdentity(prisma, tx, row, seed, secretRef, binding, payload, create,
          scenario === 'GitHub identity recovery on refresh')
        throw rollback
      }), error => error === rollback)
      return
    }
    if (scenario === 'computer-less aliases across teams') {
      await assert.rejects(prisma.$transaction(async tx => {
        const project = await tx.project.create({ data: { name: randomUUID(), organizationId } })
        const team = await tx.team.create({ data: { name: randomUUID(), projectId: project.id } })
        const other = await tx.executor.create({ data: { organizationId, pairingTeamId: team.id,
          pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'sibling' } })
        await tx.devTicketIsolation.create({ data: { ...row, secretRef } })
        const route = { executorId: other.id, environmentId: randomUUID() }
        await tx.executorT3Environment.create({ data: route })
        const alias = await tx.projectSetupReference.create({ data: { ...scope, agentId, requesterId: seed.editorId,
          t3ProjectId: 'shared-label', environmentId: sibling, columnIds: [],
          expiresAt: new Date(Date.now() + 60000) } })
        const launch = (team = other.pairingTeamId) => requireUnisolatedLaunch(tx, route,
          [{ kind: 'project', scope: 'existing', id: 'shared-label' }], undefined, undefined, team)
        const denied = { code: 'T3_ENVIRONMENT_SCOPE_DENIED' }
        await launch()
        await assert.rejects(launch(teamId), denied)
        await tx.projectSetupReference.update({ where: { id: alias.id }, data: { computerId: other.id } })
        await assert.rejects(launch(), denied)
        await tx.projectSetupReference.update({ where: { id: alias.id },
          data: { computerId: null, environmentId: route.environmentId } })
        await assert.rejects(launch(), denied)
        await tx.projectSetupReference.delete({ where: { id: alias.id } })
        await tx.devEnvironment.create({ data: { id: sibling, organizationId, teamId } })
        const link = await tx.devThreadLink.create({ data: { ...scope, taskId, agentId, environmentId: sibling,
          remoteProjectId: 'shared-label', requestKey: randomUUID(), requestDigest: 'fixture',
          credentialDigest: 'fixture', role: 'implementer', title: 'Alias', runId: ctx.run.id } })
        await launch()
        await tx.devEnvironment.update({ where: { id: sibling }, data: { machineId: other.id } })
        await assert.rejects(launch(), denied)
        await tx.devThreadLink.delete({ where: { id: link.id } })
        await tx.devTicketWriter.create({ data: { ...scope, id: writerId, taskId, workId: work.id, agentId,
          source: 't3', requestKey: randomUUID(), assignmentRevision: 0, generation: 0,
          intent: { t3ProjectId: 'shared-label' } } })
        await launch()
        await tx.devTicketWriter.update({ where: { id: writerId }, data: { machineId: other.id } })
        await assert.rejects(launch(), denied)
        throw rollback
      }), error => error === rollback)
      return
    }
    if (scenario.endsWith('launch evidence')) {
      await assert.rejects(prisma.$transaction(async tx => {
        await checkLaunchEvidence(tx, row, seed.editorId, scenario === 'queued launch evidence')
        throw rollback
      }), error => error === rollback)
      return
    }
    if (scenario === 'team boundaries') {
      await assert.rejects(prisma.$transaction(async tx => {
        await tx.devTicketIsolation.create({ data: { ...row, secretRef } })
        await tx.devTicketWriter.create({ data: { ...scope, id: writerId, taskId, workId: work.id, agentId,
          machineId: machine.id, source: 't3', requestKey: randomUUID(), assignmentRevision: 0, generation: 0,
          intent: { t3ProjectId: 'ordinary', repository: { host: row.host, repositoryId: row.repositoryId } } } })
        const otherOrg = await tx.organization.create({ data: { name: randomUUID() } })
        for (const org of [organizationId, otherOrg.id]) {
          const project = await tx.project.create({ data: { name: randomUUID(), organizationId: org } })
          const team = await tx.team.create({ data: { name: randomUUID(), projectId: project.id,
            externalTeamId: org === organizationId ? null : 'external-' + randomUUID() } })
          const other = await tx.executor.create({ data: { organizationId: org,
            pairingTeamId: team.externalTeamId ?? team.id,
            pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'ordinary' } })
          const route = { executorId: other.id, environmentId: randomUUID() }
          await tx.executorT3Environment.create({ data: route })
          await tx.devEnvironment.create({ data: { machineId: other.id, teamId: team.id, organizationId: org } })
          await requireUnisolatedLaunch(tx, route, [{ kind: 'project', scope: 'existing', id: 'ordinary' }])
          await assert.rejects(requireUnisolatedLaunch(tx, route, [
            { kind: 'project', scope: 'existing', id: projectId },
          ]), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
        }
        throw rollback
      }), error => error === rollback)
      return
    }
    if (scenario === 'native repository aliases') {
      await assert.rejects(prisma.$transaction(async tx => {
        const alias = await tx.project.create({ data: { name: randomUUID(), organizationId } })
        const other = await tx.executor.create({ data: { organizationId, pairingTeamId: teamId,
          pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'ordinary' } })
        await tx.agentTrigger.create({ data: { agentId, type: 'webhook', targetChannelId: channelId,
          scopeProjectId: alias.id, enabled: true, status: 'active',
          config: { repositorySource: { ...source, projectId: alias.id } } } })
        await tx.devTicketWriter.create({ data: { ...scope, id: writerId, projectId: alias.id, taskId,
          workId: work.id, agentId, machineId: other.id, source: 'native', requestKey: randomUUID(),
          assignmentRevision: 0, generation: 0, sessionId, intent: { root: 'acme' } } })
        await assert.rejects(requireIsolationDrain(tx, row), /Ticket coding access/)
        await tx.devTicketWriter.delete({ where: { id: writerId } })
        await requireIsolationDrain(tx, row)
        // Reserve the verified alias. The original ticket is still ordinary and on another Computer.
        const ordinary = { ...binding, executorId: other.id }
        const issued = await isolatedTicketPayload(tx, ordinary, payload, create)
        await tx.devTicketIsolation.create({ data: { ...row, projectId: alias.id, secretRef } })
        await assert.rejects(isolatedTicketPayload(tx, ordinary, payload, create), /Ticket coding access/)
        await assert.rejects(isolatedTicketPayload(tx, ordinary, issued), /Ticket coding access/)
        throw rollback
      }), error => error === rollback)
      return
    }
    if (scenario === 'broker scope and enrollment drain' || scenario === 'workspace aliases') {
      const dir = await mkdtemp(join(tmpdir(), 'workspace-'))
      const prior = process.env.NESSIE_TICKET_WORKSPACES_FILE
      try {
        const path = join(dir, 'policy.json')
        process.env.NESSIE_TICKET_WORKSPACES_FILE = path
        await assert.rejects(prisma.$transaction(async tx => {
          const other = await tx.executor.create({ data: { organizationId, pairingTeamId: teamId,
            pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'registered' } })
          const registered = { executorId: other.id, environmentId: randomUUID() }
          await tx.executorT3Environment.create({ data: registered })
          const policy = { ...scope, environmentId, machineId: other.id, revision: randomUUID(),
            t3EnvironmentId: registered.environmentId, t3ProjectId: 'opaque', providers: ['codex'], installed: [],
            isolation: 'dedicated_branch_only', publisherTokenFile: '/fixture', ticketOrigin: 'https://example.org',
            repository: { host: row.host, repository: row.repository, repositoryId: row.repositoryId,
              provider: 'github', base: 'main', draft: true, publisher: 'fixture' } }
          await writeFile(path, JSON.stringify([policy]))
          const commandId = randomUUID(), threadId = randomUUID()
          const route = { ...registered, commandId }
          const launch = () => requireUnisolatedLaunch(tx, route, [
            { kind: 'project', id: 'opaque', scope: 'existing' }, { kind: 'thread', id: threadId, scope: 'create' },
          ])
          await tx.devEnvironment.update({ where: { id: environmentId }, data: { machineId: other.id } })
          if (scenario === 'workspace aliases') {
            await requireUnisolatedLaunch(tx, registered, [{ kind: 'project', id: 'unmapped', scope: 'existing' }])
            const alias = await tx.project.create({ data: { name: randomUUID(), organizationId } })
            await tx.devTicketIsolation.create({ data: { ...row, projectId: alias.id, environmentId: sibling,
              repositoryId: '111', secretRef } })
            await launch()
            await tx.agentTrigger.create({ data: { agentId, type: 'webhook', targetChannelId: channelId,
              scopeProjectId: projectId, enabled: true, status: 'active',
              config: { repositorySource: { ...source, repositoryId: '111' } } } })
            await assert.rejects(launch(), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
            await tx.executorHostSession.create({ data: { executorId: other.id, sessionId, ownerKey: 'fixture',
              title: 'thread', agent: 'codex', root: 'repo', status: 'working',
              reportedAt: new Date(), requestedUntil: new Date() } })
            await tx.executorT3SessionSource.create({ data: { ...registered, sessionId, threadId,
              projectRef: 'opaque', sourceKind: 'managed', sourceStorageKey: 'fixture', sourceSchemaVersion: 1 } })
            await assert.rejects(requireUnisolatedLaunch(tx, registered, [
              { kind: 'thread', scope: 'existing', id: threadId },
            ], undefined, undefined, randomUUID()), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
            throw rollback
          }
          const launchScope = await launch()
          assert.equal(launchScope.binding?.repositoryId, row.repositoryId)
          const receipt = { ...route, actorReference: {}, fingerprint: 'hmac-sha256:' + 'a'.repeat(64),
            fingerprintKeyVersion: 'v1', launchScope }
          const where = { executorId_environmentId_commandId: route }
          await tx.executorT3CommandReceipt.create({ data: receipt })
          await writeFile(path, JSON.stringify([{ ...policy, revision: randomUUID() }]))
          await assert.rejects(launch(), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
          await writeFile(path, JSON.stringify([policy]))
          await launch()
          await tx.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
          await requireIsolationDrain(tx, row)
          // A second registered project with the same repository cannot outlive enrollment.
          const alias = { ...route, commandId: randomUUID() }
          const aliasKey = { executorId_environmentId_commandId: alias }
          await tx.executorT3CommandReceipt.create({ data: { ...receipt, ...alias,
            launchScope: { ...launchScope, projectIds: [randomUUID()] } } })
          const drain = () => requireIsolationDrain(tx, row)
          await tx.executorT3CommandReceipt.update({ where: aliasKey, data: { launchOfferedAt: new Date() } })
          await assert.rejects(drain(), /Ticket coding access/)
          await tx.executorT3CommandReceipt.update({ where: aliasKey, data: { state: 'unknown' } })
          await assert.rejects(drain(), /Ticket coding access/)
          await tx.executorT3CommandReceipt.update({ where: aliasKey,
            data: { state: 'rejected', rejectionCode: 'fixture' } })
          await drain()
          await tx.devTicketIsolation.create({ data: { ...row, secretRef } })
          await tx.devEnvironment.update({ where: { id: environmentId }, data: { machineId: other.id } })
          await assert.rejects(launch(), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
          await tx.devTicketIsolation.delete({ where: { projectId } })
          await tx.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
          await tx.executorT3CommandReceipt.update({ where,
            data: { state: 'admitted', sourceSequence: 1n, launchOfferedAt: new Date() } })
          await assert.rejects(drain(), /Ticket coding access/)
          await tx.executorT3CommandReceipt.update({ where,
            data: { state: 'provider_observed', providerObservationRef: 'fixture' } })
          await assert.rejects(drain(), /Ticket coding access/)
          throw rollback
        }), error => error === rollback)
      } finally {
        if (prior === undefined) delete process.env.NESSIE_TICKET_WORKSPACES_FILE
        else process.env.NESSIE_TICKET_WORKSPACES_FILE = prior
        await rm(dir, { recursive: true, force: true })
      }
      return
    }
    if (scenario === 'import provenance') {
      await assert.rejects(prisma.$transaction(async tx => {
        await tx.devTicketIsolation.create({ data: { ...row, secretRef } })
        const connection = await tx.boardSourceConnection.create({ data: { organizationId,
          ownerUserId: seed.editorId, provider: 'github', externalAccountId: randomUUID() } })
        const board = await tx.boardSource.create({ data: { organizationId, projectId, connectionId: connection.id,
          name: 'github', provider: 'github', container: { kind: 'repository', owner: 'fixture', repo: 'client' },
          containerKey: 'repo:fixture/client', createdByUserId: seed.editorId } })
        await tx.task.update({ where: { id: taskId }, data: { importedSourceId: board.id,
          importedRepositoryId: row.repositoryId, externalLink: { create: { organizationId, sourceId: board.id,
            externalId: 'I_1', externalKey: '#1', externalUrl: 'https://github.com/fixture/client/issues/1' } } } })
        const launch = () => isolatedTicketPayload(tx, binding, payload, create)
        const issued = await launch()
        await isolatedTicketPayload(tx, binding, issued)
        for (const importedRepositoryId of ['999', null]) {
          await tx.task.update({ where: { id: taskId }, data: { importedRepositoryId } })
          await assert.rejects(launch(), /Ticket coding access/)
          await assert.rejects(isolatedTicketPayload(tx, binding, issued), /Ticket coding access/)
        }
        await tx.taskExternalLink.delete({ where: { taskId } })
        await assert.rejects(launch(), /Ticket coding access/)
        throw rollback
      }), error => error === rollback)
      return
    }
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
    await assert.rejects(prisma.$transaction(async tx => {
      const other = await tx.executor.create({ data: { organizationId, pairingTeamId: teamId,
        pairingOwnerUserId: seed.editorId, status: 'online', scopeKind: 'private', label: 'other' } })
      const clean = { executorId: other.id, environmentId: randomUUID() }
      await tx.executorT3Environment.create({ data: clean })
      await tx.executorT3Environment.create({ data: { ...clean, environmentId: sibling } })
      const denied = { code: 'T3_ENVIRONMENT_SCOPE_DENIED' }
      await assert.rejects(requireUnisolatedLaunch(tx, clean, []), denied)
      await assert.rejects(requireUnisolatedLaunch(tx, clean, [
        { kind: 'project', id: 'unlisted-alias', scope: 'existing' },
      ]), denied)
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
