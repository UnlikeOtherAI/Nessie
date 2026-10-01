import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import {
  createAuthControlAdmitter, enqueueQueueJob, getAuthControl, parseOriginalBrowserTeardownIntent,
  type OriginalBrowserTeardownIntent, type TeamScopeAdmission,
} from '../../src/index.js'
import { preparePrivateMaintenanceHome, type MaintenanceFixture } from './maintenance-fixture.js'

type Home = Awaited<ReturnType<typeof preparePrivateMaintenanceHome>>
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
type ProviderSecret = Readonly<{ ref: string; ciphertext: string; iv: string; authTag: string }>

export const createBrowserTeardownFixture = async (
  f: MaintenanceFixture, existingHome?: Home, providerSecret?: ProviderSecret,
) => {
  for (const [index, human] of f.org.externalOrgId ? [] : f.humans.entries()) {
    await f.fixture.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: f.org.id, userId: human.id } },
      update: {}, create: { organizationId: f.org.id, userId: human.id, role: index === 0 ? 'owner' : 'admin' } })
    for (const team of f.teams) await f.fixture.teamMember.upsert({
      where: { teamId_userId: { teamId: team.id, userId: human.id } },
      update: {}, create: { teamId: team.id, userId: human.id, role: 'member' } })
  }
  const home = existingHome ?? await preparePrivateMaintenanceHome(f, 0)
  let connectionId: string | undefined
  const humanControl = (proof: number, evidence = 'b'.repeat(64)) => createAuthControlAdmitter({ verify: async () => {
    const { human, team } = f.identity(proof)
    return { kind: 'interactive_session', issuerId: 'nessie.session.v1', authorityRef: f.sessions[proof]!.id,
      authorityFence: '0', organizationId: f.org.id, teamId: team.id, principalId: human.id, subjectVersion: '0',
      externalOrganizationId: f.org.externalOrgId, externalTeamId: team.externalTeamId,
      evidenceDigest: evidence, expiresAt: Date.now()+30_000 }
  } })
  const execute = async (ttlSeconds = 120) => {
    const original = await f.scoped(0, async () => {
      const thread = await f.db.thread.create({ data: { channelId: home.channel.id, agentId: home.agent.id } })
      const message = await f.db.message.create({ data: { threadId: thread.id, userId: f.humans[0]!.id,
        role: 'user', content: 'Original private browser request' } })
      const run = await f.db.run.create({ data: { agentId: home.agent.id, threadId: thread.id,
        principalUserId: f.humans[0]!.id, status: 'running', executorToken: randomUUID() } })
      const task = await f.db.task.create({ data: { organizationId: f.org.id, runId: run.id, agentId: home.agent.id,
        projectId: home.project.id, ownerUserId: f.humans[0]!.id, title: 'Original private browser task' } })
      if (!connectionId) {
        const minted = await f.db.mcpOAuthSecret.create({ data: providerSecret ?? {
          ref: `browser_fixture_${randomUUID()}`, ciphertext: 'Original encrypted provider key',
          iv: 'Original iv', authTag: 'Original tag' } })
        connectionId = (await f.db.cloudBrowserConnection.create({ data: { organizationId: f.org.id,
          scope: 'user', userId: f.humans[0]!.id, createdByUserId: f.humans[0]!.id, apiKeyRef: minted.ref } })).id
      }
      const connection = await f.db.cloudBrowserConnection.findUniqueOrThrow({ where: { id: connectionId } })
      const secret = await f.db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref: connection.apiKeyRef } })
      const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext: {
        actor: { actorType: 'agent', actorId: home.agent.id },
        tenant: { organizationId: f.org.id, teamId: f.teams[0]!.id,
          projectId: home.project.id, channelId: home.channel.id },
        actionContext: { requestId: randomUUID(), effectiveUserId: f.humans[0]!.id,
          agentId: home.agent.id, threadId: thread.id, taskId: task.id },
      }, agentId: home.agent.id, messageId: message.id, runId: run.id, taskId: task.id, threadId: thread.id })
      const idempotencyKey = `original_browser_${randomUUID()}`
      const queue = await f.db.$transaction(async (tx) => {
        assert.equal(await enqueueQueueJob(tx, { topic: 'run.execute', idempotencyKey, payload }), true)
        return tx.queueJob.findUniqueOrThrow({ where: { organizationId_teamId_topic_idempotencyKey: {
          organizationId: f.org.id, teamId: f.teams[0]!.id, topic: 'run.execute', idempotencyKey,
        } } })
      })
      return { thread, message, run, task, secret, connection, queueId: queue.id, payload }
    })
    return { ...original, job: await f.claimJob(original.queueId, 'run.execute', ttlSeconds) }
  }
  const capture = async (original: Awaited<ReturnType<typeof execute>>, lifetimeMs = 90_000) => {
    const job = original.job
    const grant = await job.scoped(async () => f.db.browserPersonalAccessGrant.create({ data: {
      organizationId: f.org.id,
      userId: f.humans[0]!.id, agentId: home.agent.id, runId: original.run.id, threadId: original.thread.id,
      origins: ['https://original.invalid'], expiresAt: new Date(Date.now()+lifetimeMs) } }))
    return grant
  }
  const activate = async (original: Awaited<ReturnType<typeof execute>>,
    grant: Awaited<ReturnType<typeof capture>>, sessionRunId: string | null = null) => {
    const job = original.job
    const card = await job.scoped(async () => f.db.agentCard.create({ data: { organizationId: f.org.id,
      channelId: home.channel.id, threadId: original.thread.id, agentId: home.agent.id, runId: original.run.id,
      messageId: original.message.id, respondentUserIds: [f.humans[0]!.id],
      spec: { private: 'Original temporary sign-in instructions' }, expiresAt: grant.expiresAt,
      browserLogin: { grantId: grant.id, mode: 'temporary', origins: grant.origins, service: 'Original service' } } }))
    await job.scoped(async () => {
      await f.db.agentCard.update({ where: { id: card.id }, data: { waitRunId: original.run.id } })
      await f.db.run.update({ where: { id: original.run.id }, data: { status: 'waiting_input', executorToken: null } })
    })
    await job.settle()
    const session = await f.scoped(0, async () => {
      const row = await f.db.cloudBrowserSession.create({ data: { organizationId: f.org.id,
        connectionId: original.connection.id, agentId: home.agent.id, threadId: original.thread.id, runId: sessionRunId,
        requestedByUserId: f.humans[0]!.id, status: 'active', browserbaseSessionId: `opaque_session_${randomUUID()}`,
        interactionTransport: 'mediated', connectCapabilityCiphertext: 'Original private viewer capability',
        originGate: { private: 'Original private viewer gate' }, expiresAt: new Date(Date.now()+90_000) } })
      await f.db.browserPersonalAccessGrant.update({ where: { id: grant.id },
        data: { sessionId: row.id, status: 'active', activatedAt: new Date() } })
      return row
    })
    return { ...original, grant, card, session, job }
  }
  const create = async (delay = 3_000) => {
    const original = await execute()
    return activate(original, await capture(original, delay))
  }
  const waitDue = async (source: Awaited<ReturnType<typeof create>>) => {
    for (;;) {
      const rows = await f.fixture.$queryRawUnsafe<Array<{ due: boolean }>>(`
        SELECT expires_at<=clock_timestamp() AS due FROM agent_cards WHERE id=$1::uuid`, source.card.id)
      if (rows[0]?.due && source.card.expiresAt!.getTime()<=Date.now()) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  const prepare = async (source: Awaited<ReturnType<typeof create>>, ttlSeconds = 120) => {
    await waitDue(source)
    const claim = await f.claim('api_agent_card_expiry', source.card.id, ttlSeconds)
    const intent = parseOriginalBrowserTeardownIntent(await f.broker.prepareOriginalBrowserTeardown(
      await claim.cap(), claim.proof))
    return { ...claim, intent, input: { ...claim.proof, ...intent } }
  }
  const authorize = async (prepared: Awaited<ReturnType<typeof prepare>>, person = 0) => {
    const opaque = prepared.intent
    const bearer = createAuthControlAdmitter({ verify: async (proof) => {
      assert.equal(proof, opaque)
      return { kind: 'credential_bearer', issuerId: 'nessie.browser.teardown.v1',
        evidenceDigest: digest(opaque.intentFence), expiresAt: Date.now()+30_000 }
    } })
    const projected = await getAuthControl().admitOriginalBrowserTeardown(await bearer.admit(opaque), prepared.input)
    assert.ok(projected && typeof projected === 'object')
    const original = projected as TeamScopeAdmission
    assert.equal(await f.broker.confirmOriginalBrowserTeardownAdmission(await humanControl(person).admit(opaque),
      prepared.input), true)
    return original
  }
  return { home, execute, capture, activate, create, prepare, authorize, humanControl, waitDue }
}

export type BrowserTeardownIntent = OriginalBrowserTeardownIntent
