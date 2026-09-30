import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { McpCatalogEntry, McpOAuthSecret, McpServerInstance, Prisma } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createAuthControlAdmitter, getAuthControl } from '../../src/index.js'
import { preparePrivateMaintenanceHome, type MaintenanceFixture } from './maintenance-fixture.js'

export const createMcpExecutionFixture = async (f: MaintenanceFixture) => {
  const home = await preparePrivateMaintenanceHome(f, 0)
  const control = createAuthControlAdmitter({ verify: async () => ({ kind: 'interactive_session',
    issuerId: 'nessie.session.v1', authorityRef: f.sessions[0]!.id, authorityFence: '0',
    organizationId: f.org.id, teamId: f.teams[0]!.id, principalKind: 'user', principalId: f.humans[0]!.id,
    subjectVersion: '0', externalOrganizationId: null, externalTeamId: null,
    evidenceDigest: 'b'.repeat(64), expiresAt: Date.now()+30_000 }) })
  type Selection = { catalog: McpCatalogEntry; secret: McpOAuthSecret; instance: McpServerInstance }
  const create = async (selected?: Selection, ttlSeconds = 120) => {
    const source = await f.scoped(0, async () => {
      const thread = await f.db.thread.create({ data: { channelId: home.channel.id, agentId: home.agent.id } })
      const message = await f.db.message.create({ data: { threadId: thread.id, userId: f.humans[0]!.id,
        role: 'user', content: 'Owned original credential use' } })
      const trigger = await f.db.agentTrigger.create({ data: { agentId: home.agent.id, type: 'manual',
        targetChannelId: home.channel.id, targetThreadId: thread.id, scopeProjectId: home.project.id } })
      const run = await f.db.run.create({ data: { agentId: home.agent.id, threadId: thread.id,
        principalUserId: f.humans[0]!.id, triggerId: trigger.id, status: 'running', executorToken: randomUUID() } })
      const task = await f.db.task.create({ data: { organizationId: f.org.id, runId: run.id, agentId: home.agent.id,
        projectId: home.project.id, ownerUserId: f.humans[0]!.id, title: 'Own execution task' } })
      const catalog = selected?.catalog ?? await f.db.mcpCatalogEntry.create({ data: { organizationId: f.org.id,
        name: `Original execution ${randomUUID()}`, label: 'Owned credential fixture', description: 'Own fixture',
        protocol: 'http', authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'X-API-Key', valuePrefix: '' },
        defaultTransportConfig: { transport: 'http', url: 'https://example.invalid/mcp' },
        ownerUserId: f.humans[0]!.id, createdBy: f.humans[0]!.id, visibility: 'private', status: 'draft' } })
      const secret = selected?.secret ?? await f.db.mcpOAuthSecret.create({ data: { ref: `secret_mcp_${randomUUID()}`,
        ciphertext: 'Own encrypted fixture bytes', iv: 'Own iv', authTag: 'Own tag' } })
      const instance = selected?.instance ?? await f.db.mcpServerInstance.create({ data: { organizationId: f.org.id,
        catalogEntryId: catalog.id, scopeType: 'user', scopeId: f.humans[0]!.id,
        credentialRef: secret.ref, installedBy: f.humans[0]!.id } })
      return { thread, message, trigger, run, task, catalog, secret, instance }
    })
    const grant = await getAuthControl().captureSourceAuthority(await control.admit('actual original local SID'), {
      kind: 'agent_trigger', sourceId: source.trigger.id, sourceGeneration: String(source.trigger.sourceAuthorityGeneration),
    }) as { id: string; kind: string; fence: string; authorizerUserId: string } | null
    assert.ok(grant && grant.authorizerUserId === f.humans[0]!.id)
    const parsed = RunExecuteJobPayloadSchema.strict().parse({ actorContext: {
      actor: { actorType: 'agent', actorId: home.agent.id },
      tenant: { organizationId: f.org.id, teamId: f.teams[0]!.id,
        projectId: home.project.id, channelId: home.channel.id },
      actionContext: { requestId: randomUUID(), effectiveUserId: f.humans[0]!.id,
        agentId: home.agent.id, threadId: source.thread.id, taskId: source.task.id },
    }, agentId: home.agent.id, messageId: source.message.id, runId: source.run.id,
    taskId: source.task.id, threadId: source.thread.id })
    const payload = JSON.parse(JSON.stringify(parsed)) as Prisma.InputJsonObject
    // Only the producer row is offline fixture data. Authority is not seeded:
    // the real capture above pins the SID, and real dispatch claims/resolves it.
    const queue = await f.fixture.queueJob.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
      isolationState: 'active', dataKind: 'TEAM_CONTENT_JOB', topic: 'run.execute', payload,
      authorizerUserId: grant.authorizerUserId, sourceAuthorityKind: grant.kind,
      sourceAuthorityRef: grant.id, sourceAuthorityFence: grant.fence } })
    await f.fixture.$executeRawUnsafe('UPDATE queue_jobs SET enqueued_at=clock_timestamp()-interval \'1 second\' WHERE id=$1::uuid',
      queue.id)
    const claim = await f.claimJob(queue.id, 'run.execute', ttlSeconds)
    return { ...source, ...claim, grant, queue, payload, home }
  }
  return { create, home }
}

export type McpExecutionFixture = Awaited<ReturnType<Awaited<ReturnType<typeof createMcpExecutionFixture>>['create']>>
