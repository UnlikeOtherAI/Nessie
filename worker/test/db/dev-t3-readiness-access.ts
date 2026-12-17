import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import type { BuiltinToolRuntimeContext as Context } from '../../src/run/tool-types.js'
import type { Fixture } from './dev-t3-readiness-checks.js'

async function register(prisma: PrismaClient, seed: Fixture['seed'], userId: string) {
  const { organizationId, teamId, agentId } = seed
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId, accountLabel: randomUUID(),
    catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: userId, installedBy: userId,
    lifecycleState: 'active' } })
  const env = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: instance.id } })
  await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance,
    descriptors: [DEV_T3_GRANT],
    classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
  const tool = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
  const allow = (enabled: boolean) => setAgentToolPolicyForRegistryEntry(prisma, {
    actorUserId: userId, actorTeamId: teamId, agentId, organizationId, toolRegistryEntryId: tool.id, enabled,
  })
  await allow(true)
  return { id: env.id, instanceId: instance.id, revoke: () => allow(false) }
}

export function readinessAccessChecks(fixture: () => Fixture) {
  it('keeps grants separate by owner and stops during the first of two granted environments', async () => {
    const { setup, seed, prisma, grant, readiness, environmentId } = fixture()
    const { teamId, outsiderId, editorId, projectId } = seed
    const other = await register(prisma, seed, outsiderId)
    const second = await register(prisma, seed, editorId)
    await grant(true)
    try {
      const ids = async (context: Context) => {
        const result = await readiness(context, { projectId }, []) as { environments: { environmentId: string }[] }
        return result.environments.map(env => env.environmentId).sort()
      }
      assert.deepEqual(await ids(await setup(outsiderId)), [other.id])
      const owner = await setup()
      const checked = prisma.$extends({ query: { devEnvironment: { async findMany({ args, query }) {
        const result = await query(args)
        assert.deepEqual(result.map(row => row.id).sort(), [environmentId, second.id].sort())
        return result
      } } } }) as unknown as PrismaClient
      assert.deepEqual(await ids({ ...owner, prisma: checked }), [environmentId, second.id].sort())
      const denied = { teamId, subject: editorId, section: 'dev' }
      await prisma.teamSectionRule.create({ data: { ...denied, allowed: false } })
      try {
        await assert.rejects(ids(owner), /No access to T3 Code setup/)
      } finally {
        await prisma.teamSectionRule.delete({ where: { teamId_subject_section: denied } })
      }
      assert.deepEqual(await ids(owner), [environmentId, second.id].sort())
      const controller = new AbortController()
      const calls: string[] = []
      await assert.rejects(runDevT3Readiness({ ...owner, signal: controller.signal }, { projectId },
        async (_db, _resolver, _org, id, signal) => {
          calls.push(id)
          return new DevT3Client(async name => {
            calls.push(name)
            controller.abort()
            assert.equal(signal?.aborted, true)
            return { content: [], isError: false, structuredContent: { projects: [], nextCursor: null } }
          }, async () => {})
        }), { name: 'AbortError' })
      assert.equal(calls.length, 2)
      assert.equal(calls[1], 'orchestrator_capabilities')
      await assert.rejects(readiness({ ...owner, expiresBy: new Date(0) }, { projectId }, calls), /unreachable/)
      assert.equal(calls.length, 2)
    } finally { await other.revoke(); await second.revoke(); await grant(false) }
  })

  it('uses the selected-team registration in a CTO DM without requiring a project', async () => {
    const { prisma, setup, seed, grant, readiness, environmentId } = fixture()
    const userId = seed.editorId
    const dm = await ensureSharedAgentDm(prisma, { ...seed, userId })
    const turn = await setup(userId, dm)
    const tenant = { organizationId: turn.actorContext.tenant.organizationId }
    const unscoped = { ...turn, actorContext: { ...turn.actorContext, tenant },
      channel: { ...turn.channel, owningTeamId: seed.teamId } }
    await assert.rejects(readiness(unscoped, { environmentId }, []), /"missing":"selected_team"/)
    const member = { teamId: seed.teamId, userId }
    await prisma.teamMember.delete({ where: { teamId_userId: member } })
    try {
      await assert.rejects(readiness(turn, { environmentId }, []), /"missing":"team_membership"/)
    } finally {
      await prisma.teamMember.create({ data: member })
    }
    const ungranted = await readiness(turn, { environmentId }, []) as { missing: string }
    assert.equal(ungranted.missing, 'nessie_ticket_thread_access')
    await grant(true)
    try {
      const result = await readiness(turn, { environmentId }, []) as {
        projectId: string | null; environments: { environmentId: string }[]
      }
      assert.equal(result.projectId, null)
      assert.deepEqual(result.environments.map(env => env.environmentId), [environmentId])
      const registration = await register(prisma, seed, userId)
      const otherTeam = await prisma.team.create({ data: { projectId: seed.projectId, name: 'Foreign team fixture' } })
      try {
        await prisma.devEnvironment.update({ where: { id: registration.id }, data: { teamId: otherTeam.id } })
        const calls: unknown[] = []
        const foreign = await readiness(turn, { environmentId: registration.id }, calls)
        const absent = await readiness(turn, { environmentId: randomUUID() }, calls)
        assert.deepEqual(foreign, absent)
        assert.deepEqual(calls, [])
      } finally {
        await prisma.devEnvironment.update({ where: { id: registration.id }, data: { teamId: seed.teamId } })
        await registration.revoke()
        await prisma.devEnvironment.delete({ where: { id: registration.id } })
        await prisma.mcpServerInstance.delete({ where: { id: registration.instanceId } })
        await prisma.team.delete({ where: { id: otherTeam.id } })
      }
      const projectRoom = await readiness(await setup(), { environmentId }, []) as { projectId: string }
      assert.equal(projectRoom.projectId, seed.projectId)
    } finally { await grant(false) }
  })

  it('matches Dev Work for unjoined public projects and includes assigned tickets', async () => {
    const { prisma, seed, setup, grant, environmentId, readiness } = fixture()
    const { organizationId, teamId, agentId, editorId: userId } = seed
    const turn = await setup(userId, await ensureSharedAgentDm(prisma, { ...seed, userId }))
    const { id: projectId } = await prisma.project.create({ data: {
      organizationId, teamId, name: 'Public', visibility: 'public',
    } })
    const task = await prisma.task.create({ data: { organizationId, projectId, title: 'Public ticket' } })
    await prisma.devThreadLink.create({ data: { organizationId, teamId, projectId, environmentId,
      taskId: task.id, agentId, runId: turn.run.id, role: 'implementer', title: 'Build', remoteProjectId: 'demo',
      requestDigest: 'fixture', credentialDigest: 'first', requestKey: randomUUID(), threadId: randomUUID(),
      state: 'idle', model: 'fixture', provider: 'codex', startedAt: new Date() } })
    const count = async () => {
      const result = await readiness(turn, { projectId }, []) as {
        environments: { choices: { models: { recordedLaunches: { count: number } }[] }[] }[]
      }
      return result.environments[0]!.choices[0]!.models[0]!.recordedLaunches.count
    }
    await grant(true)
    try {
      assert.equal(await count(), 0)
      await prisma.task.update({ where: { id: task.id }, data: { assigneeUserId: userId } })
      assert.equal(await count(), 1)
    } finally { await grant(false) }
  })
}
