import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { DevAgentCapacitySchema } from '@nessie/schemas'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { MAX_TOOL_RESULT_CHARS, truncateToolResult } from '../../src/run/tool-util.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { fixtureRoute } from './dev-ticket-writer.js'
import type { Fixture } from './dev-t3-readiness-checks.js'

function parseReport(raw: string) {
  const result = DevAgentCapacitySchema.parse(JSON.parse(truncateToolResult(raw)))
  assert.ok(raw.length < MAX_TOOL_RESULT_CHARS)
  return result
}

export function machineReportChecks(fixture: () => Fixture) {
  it('keeps five Computers and counts the omitted projects in the wrapped capacity report', async () => {
    const { prisma, seed, setup } = fixture()
    const { organizationId, teamId, projectId, editorId, agentId } = seed
    const machineIds: string[] = [], environmentIds: string[] = [], instanceIds: string[] = []
    try {
      for (let index = 0; index < 5; index++) {
        const instance = await prisma.mcpServerInstance.create({ data: {
          organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: editorId,
          installedBy: editorId, accountLabel: `Fleet instance ${index}`, lifecycleState: 'active',
        } })
        instanceIds.push(instance.id)
        const env = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: instance.id } })
        environmentIds.push(env.id)
        await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance,
          descriptors: [DEV_T3_GRANT],
          classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
        const tool = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
        await setAgentToolPolicyForRegistryEntry(prisma, { actorUserId: editorId, actorTeamId: teamId, agentId,
          organizationId, toolRegistryEntryId: tool.id, enabled: true })
        const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
          pairingOwnerUserId: editorId, label: `Fleet Computer ${index}`, scopeKind: 'private', status: 'online' } })
        machineIds.push(machine.id)
        await bindFixtureDevHost(prisma, env.id, machine.id)
      }
      const projects = Array.from({ length: 50 }, (_, index) => ({
        id: `project-${index}-${'a'.repeat(80)}`, title: `${'team'.repeat(15)}/${'name'.repeat(20)}-${index}`,
      }))
      const client = new DevT3Client(async (tool, args) => ({
        content: [], isError: false, structuredContent: tool === 't3_project_list' ? { projects, nextCursor: null }
          : { id: args.projectId, repositoryIdentity: { locator: { source: 'git-remote',
            remoteUrl: 'https://forge.example/' + projects.find(project => project.id === args.projectId)!.title } } },
      }), async () => {})
      const routes = async () => environmentIds.flatMap((id, index) => projects.map(project => {
        const route = fixtureRoute(seed, id, machineIds[index]!)
        return { ...route, t3ProjectId: project.id, repository: { ...route.repository, repository: project.title } }
      }))
      const dm = await ensureSharedAgentDm(prisma, { ...seed, userId: editorId })
      const turn = { ...await setup(editorId, dm), resolvedBuiltinToolIds: new Set(['dev_t3_readiness']) }
      let inFlight = 0, maxInFlight = 0
      const connect = async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise(resolve => setTimeout(resolve, 25))
        inFlight -= 1
        return { client, credentialDigest: 'fixture' }
      }
      const report = parseReport((await runDevMachines(turn, connect, routes, projectId)).outputPreview)
      assert.ok(maxInFlight > 1 && maxInFlight <= 4,
        `expected bounded parallel environment probes (2..4), observed maxInFlight=${maxInFlight}`)
      assert.deepEqual(new Set(report.machines.map(machine => machine.id)), new Set(machineIds))
      for (const machine of report.machines) {
        assert.equal(machine.repositoryCheckout, 'matched')
        assert.equal(machine.environments.length, 1)
        const env = machine.environments[0]!
        assert.equal(env.projects.length + (env.projectsOmitted ?? 0), projects.length)
      }
      const env = report.machines.flatMap(machine => machine.environments).find(row => row.projectsOmitted)!
      assert.ok(env)
      const omitted = projects.find(project => !env.projects.some(visible => visible.id === project.id))!
      const found = parseReport((await runDevMachines(turn, connect, routes, projectId,
        { environmentId: env.id, t3ProjectId: omitted.id })).outputPreview)
      assert.deepEqual(found.machines.flatMap(machine => machine.environments.flatMap(row => row.projects)), [omitted])
    } finally {
      await prisma.devEnvironment.deleteMany({ where: { id: { in: environmentIds } } })
      await prisma.executor.deleteMany({ where: { id: { in: machineIds } } })
      await prisma.mcpServerInstance.deleteMany({ where: { id: { in: instanceIds } } })
    }
  })

  it('pages 200 Computers with explicit omissions and keeps live admission facts', async t => {
    const { prisma, seed, setup } = fixture()
    const { organizationId, teamId, editorId, agentId } = seed
    const policy = (await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).toolPolicy
    const tool = (await ensureExecutorLogicalTools(prisma, organizationId)).get('mcp.call')!
    const now = new Date(), capturedAt = now.toISOString()
    const monitorCiphertext = encryptExecutorCommandJson('dev-fixture', {
      capturedAt, os: 'windows', processor: 'fixture', cpu: 4, gpu: null, history: [], memoryUsedBytes: 8,
      memoryTotalBytes: 100, diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 45,
      processes: [], subscriptions: [],
    })
    const ids = Array.from({ length: 201 }, () => randomUUID())
    const unauthorized = randomUUID()
    try {
      await prisma.executor.createMany({ data: ids.map((id, index) => ({
        id, organizationId, pairingTeamId: teamId, pairingOwnerUserId: editorId, scopeKind: 'private', status: 'online',
        label: `Fleet Computer ${String(index).padStart(3, '0')}`, lastSeenAt: now, monitorObservedAt: now, monitorCiphertext,
      })) })
      await prisma.executor.create({ data: { id: unauthorized, organizationId, pairingTeamId: teamId,
        pairingOwnerUserId: editorId, scopeKind: 'private', status: 'online', label: 'ZZ Unassigned Computer' } })
      await prisma.executorPrivateAssignment.createMany({ data: ids.map(executorId => ({
        executorId, agentId, principalKind: 'agent', role: 'use',
      })) })
      await prisma.executorAgentOperationGrant.createMany({ data: ids.map(executorId => ({
        executorId, agentId, operationKey: 'mcp.call', state: 'allowed', authorizationRevision: 1,
        updatedByUserId: editorId,
      })) })
      await prisma.agent.update({ where: { id: agentId },
        data: { toolPolicy: { ...(policy as object), [tool]: true } } })
      const dm = await ensureSharedAgentDm(prisma, { ...seed, userId: editorId })
      const turn = { ...await setup(editorId, dm), resolvedBuiltinToolIds: new Set<string>() }
      // A slow database can outlast the 30-second load sample during pagination.
      // Hold only Date steady. Real timeouts and the production expiry rule stay active.
      t.mock.timers.enable({ apis: ['Date'], now: now.getTime() })
      const seen: string[] = []
      let machineOffset: number | undefined = 0
      while (machineOffset !== undefined) {
        const report = parseReport((await runDevMachines(turn, undefined, undefined, undefined,
          { machineOffset })).outputPreview)
        assert.ok(report.machines.length)
        assert.equal(report.machines.length + (report.machinesOmitted ?? 0), 200)
        for (const row of report.machines) {
          assert.equal(row.load?.cpu, 4)
          assert.equal(row.platform, 'windows')
          assert.equal(typeof row.now.sessions.available, 'boolean')
          assert.equal(typeof row.standaloneT3?.reason, 'string')
          seen.push(row.id)
        }
        if (report.nextMachineOffset !== undefined) assert.ok(report.nextMachineOffset > machineOffset)
        machineOffset = report.nextMachineOffset
      }
      assert.deepEqual(seen, ids.slice(0, 200))
      const focus = async (machineId: string) => parseReport((await runDevMachines(turn, undefined,
        undefined, undefined, { machineId })).outputPreview).machines
      const omitted = ids[200]!
      t.mock.timers.tick(30_000)
      const fresh = await focus(omitted)
      assert.deepEqual(fresh.map(row => row.id), [omitted])
      assert.equal(fresh[0]!.load?.cpu, 4)
      t.mock.timers.tick(1)
      const stale = await focus(omitted)
      assert.deepEqual(stale.map(row => row.id), [omitted])
      assert.equal(stale[0]!.load, null)
      assert.deepEqual(await focus(unauthorized), [])
    } finally {
      await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: policy as Record<string, boolean> } })
      await prisma.executor.deleteMany({ where: { id: { in: [...ids, unauthorized] } } })
    }
  })
}
