import assert from 'node:assert/strict'
import { it } from 'node:test'
import { DevT3Client } from '@nessie/mcp-manage'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { fixtureRoute } from './dev-ticket-writer.js'
import type { Fixture } from './dev-t3-readiness-checks.js'

export function approvedProjectChecks(fixture: () => Fixture) {
  it('lists only repository-approved T3 projects in a CTO DM and its joined project room', async () => {
    const { prisma, seed, environmentId, grant, setup } = fixture()
    const { organizationId, projectId, teamId, editorId } = seed
    const host = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: editorId, scopeKind: 'private', status: 'online', label: 'Fixture host' } })
    const source = { ...fixtureRoute(seed, environmentId, host.id), isolation: 'stock' as const, t3ProjectId: '' }
    const sameName = { ...source, repository: { ...source.repository, host: 'different-forge.example' } }
    const routes = async () => [sameName, source]
    const projects = [{ id: 'allowed', title: 'Personal local title' }, { id: 'other-team', title: 'Other team secret' }]
    const client = new DevT3Client(async (name, args) => {
      if (name === 't3_project_read' && !projects.some(project => project.id === args.projectId)) {
        return { isError: true, content: [],
          structuredContent: { code: 'invalid_request', message: 'The project was not found.' } }
      }
      const structuredContent = name === 't3_project_list' ? { projects, nextCursor: null }
        : name === 't3_project_read' ? { id: args.projectId, repositoryIdentity: { locator: {
          source: 'git-remote', remoteUrl: args.projectId === 'allowed' ? 'git@forge.example:demo/app.git'
            : 'git@forge.example:other/app.git',
        } }, defaultModelSelection: { instanceId: 'codex', model: 'fixture' } }
        : { providers: [{ providerInstanceId: 'codex', driverKind: 'codex', canRunChildTask: true,
          models: [{ id: 'fixture' }], constraints: [] }] }
      return { isError: false, content: [], structuredContent }
    }, async () => {})
    await bindFixtureDevHost(prisma, environmentId, host.id)
    await grant(true)
    try {
      const dm = await ensureSharedAgentDm(prisma, { ...seed, userId: editorId })
      for (const channel of [dm, seed.channelId]) {
        const turn = { ...await setup(editorId, channel), resolvedBuiltinToolIds: new Set(['dev_t3_readiness']) }
        const check = async (t3ProjectId: string) => {
          const { outputPreview } = await runDevT3Readiness(turn, { projectId, t3ProjectId },
            async () => client, routes)
          assert.doesNotMatch(outputPreview!, /Other team secret|Personal local title|other-team/)
          return JSON.parse(outputPreview!).environments[0]
        }
        const allowed = await check('allowed')
        assert.deepEqual(allowed.projects, [{ id: 'allowed', title: 'demo/app' }])
        assert.equal(allowed.userDecision.projectDefault.model, 'fixture')
        assert.equal((await check('other-team')).reason, 'project_unlisted')
        assert.equal((await check('missing')).reason, 'project_unlisted')
        const capacity = await runDevMachines(turn, async () => ({ client, credentialDigest: 'fixture' }),
          routes, projectId)
        assert.doesNotMatch(capacity.outputPreview!, /Other team secret|Personal local title|other-team/)
        const report = JSON.parse(capacity.outputPreview!)
        assert.deepEqual(report.standaloneRepository, JSON.parse((await runDevT3Readiness(turn, { projectId },
          async () => client, routes)).outputPreview!).standaloneRepository)
        assert.equal(report.standaloneRepository.nextStep, 'verify_project_repository_webhook')
        if (channel === dm) {
          const machine = report.machines.find((item: { id: string }) => item.id === host.id)
          assert.equal(machine?.repositoryCheckout, 'matched')
          assert.deepEqual(machine.environments[0].projects, allowed.projects)
        } else {
          assert.ok(!report.machines.some((item: { id: string }) => item.id === host.id))
        }
      }
    } finally {
      await grant(false)
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
      await prisma.executor.delete({ where: { id: host.id } })
    }
  })

  it('retains Dev and owner disclosure for Computer capacity without a T3 registration grant', async () => {
    const { prisma, seed, setup } = fixture()
    const { organizationId, teamId, editorId: userId, agentId } = seed
    const policy = (await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).toolPolicy
    const tool = (await ensureExecutorLogicalTools(prisma, organizationId)).get('mcp.call')!
    const host = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: userId, scopeKind: 'private', status: 'online', label: 'Fixture host', lastSeenAt: new Date(),
      operationGrants: { create: { agentId, operationKey: 'mcp.call', state: 'allowed',
        authorizationRevision: 1, updatedByUserId: userId } },
      privateAssignments: { create: { principalKind: 'agent', agentId, role: 'use' } },
    } })
    try {
      await prisma.agent.update({ where: { id: agentId },
        data: { toolPolicy: { ...(policy as object), [tool]: true } } })
      const channelId = await ensureSharedAgentDm(prisma, { ...seed, userId })
      const turn = { ...await setup(userId, channelId), resolvedBuiltinToolIds: new Set<string>() }
      const report = JSON.parse((await runDevMachines(turn)).outputPreview!)
      assert.deepEqual(report.machines.map((row: { id: string }) => row.id), [host.id])
      assert.deepEqual(turn.consumedSources!.list(), [
        { scopeType: 'dev_section', scopeId: teamId }, { scopeType: 'user', scopeId: userId },
        { scopeType: 'channel', scopeId: channelId },
      ])
    } finally {
      await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: policy as Record<string, boolean> } })
      await prisma.executor.delete({ where: { id: host.id } })
    }
  })
}
