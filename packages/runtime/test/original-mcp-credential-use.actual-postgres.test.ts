import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, encryptWithKeyRing,
  AT_REST_SECRET_PURPOSE, toEncryptionKeyRing, readOriginalMcpExecution,
  type OriginalMcpCredentialUse } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createOriginalTeamMcpFetch } from '../../mcp-manage/src/mcp-security.js'
import { createPgSecretStore } from '../../mcp-manage/src/mcp-oauth-secret-store.js'
import { withSharedTeamFixture } from '../../team-admin/test/shared-team-postgres-fixture.js'
import { notificationWorkerFixture } from '../../../worker/test/helpers/notification-worker-fixture.js'

const encryption = 'original-credential-use-fixture-only'
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const provider = () => {
  const reached = deferred(), release = deferred()
  let effects = 0
  const fetchImpl: typeof fetch = async () => {
    effects += 1; reached.resolve(); await release.promise
    return Response.json({ result: 'PRIVATE-ORIGINAL-CREDENTIAL-PROVIDER-SENTINEL' })
  }
  return { reached, release, fetchImpl, effects: () => effects }
}

test('opaque original credential use pins private selection and bytes through actual provider awaits',
  { timeout: 180_000 }, async (t) => withSharedTeamFixture(async (f) => {
    const store = createPgSecretStore(f.db, encryption)
    const own = { organizationId: f.organization.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const ref = await f.run(0, 0, () => store.put({ accessToken: 'ORIGINAL-CREDENTIAL-BYTES-SENTINEL' }))
    const entry = await f.run(0, 0, () => f.db.mcpCatalogEntry.create({ data: { ...own,
      dataKind: 'TEAM_CATALOG_ENTRY', ownerUserId: f.people[0]!.id, createdBy: f.people[0]!.id,
      name: `use-proof-${randomUUID()}`,
      label: 'Original private credential proof', description: 'Private fixture', protocol: 'http',
      authMethod: 'bearer', authConfig: { method: 'bearer' }, status: 'published', visibility: 'private',
      defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    } }))
    const instance = await f.run(0, 0, () => f.db.mcpServerInstance.create({ data: { ...own,
      catalogEntryId: entry.id, scopeType: 'user', scopeId: f.people[0]!.id,
      credentialRef: ref, installedBy: f.people[0]!.id, lifecycleState: 'active',
    } }))
    const capture = () => captureOriginalMcpCredentialUse({ instanceId: instance.id, credentialRef: ref })
    const fetchWith = (use: OriginalMcpCredentialUse, fetchImpl: typeof fetch) =>
      createOriginalTeamMcpFetch({ originalCredentialUse: use, fetchImpl, resolveHost: async () => ['93.184.216.34'] })
    try {
      await t.test('actual owner gets only a frozen brand and closed metadata; copied brands never authorize', async () => {
        await f.run(0, 0, async () => {
          const use = await capture()
          assert.ok(Object.isFrozen(use)); assert.deepEqual(Object.keys(use), [])
          const projection = await assertOriginalMcpCredentialUse(use)
          assert.ok(Object.isFrozen(projection))
          assert.deepEqual(Object.keys(projection).sort(), ['credentialEpoch', 'credentialMintId', 'credentialRef',
            'instanceId', 'triggerId', 'useReceiptId'])
          assert.equal(projection.instanceId, instance.id)
          assert.equal(projection.credentialRef, ref)
          assert.equal(projection.triggerId, null)
          await assert.rejects(assertOriginalMcpCredentialUse({ ...use } as OriginalMcpCredentialUse), TeamScopeError)
          const fetch = await fetchWith(use, async () => Response.json({ ok: true }))
          assert.deepEqual(await (await fetch('https://93.184.216.34/mcp')).json(), { ok: true })
        })
      })
      await t.test('same-Team peer and same-org sibling cannot capture the private credential or adopt its receipt', async () => {
        for (const [team, person] of [[0, 1], [1, 0]] as const) {
          const original = await f.run(0, 0, capture)
          await f.run(team, person, async () => {
            await assert.rejects(capture(), TeamScopeError)
            await assert.rejects(assertOriginalMcpCredentialUse(original), TeamScopeError)
            assert.deepEqual(await f.db.$queryRaw`SELECT ciphertext FROM mcp_oauth_secret WHERE ref=${ref}`, [])
          })
          await f.run(0, 0, () => assert.rejects(assertOriginalMcpCredentialUse(original), TeamScopeError))
        }
      })
      await t.test('replacement bytes retain their mint but retire an older captured epoch and provider result', async () => {
        const before = await f.run(0, 0, async () => assertOriginalMcpCredentialUse(await capture()))
        const held = provider()
        const use = await f.run(0, 0, capture)
        const work = f.run(0, 0, async () => (await (await fetchWith(use, held.fetchImpl))(
          'https://93.184.216.34/mcp')).json())
        const refusal = assert.rejects(work, TeamScopeError)
        try {
          await Promise.race([held.reached.promise, work])
          const encrypted = encryptWithKeyRing(toEncryptionKeyRing(encryption), AT_REST_SECRET_PURPOSE.mcpOauth,
            JSON.stringify({ accessToken: 'REPLACEMENT-CREDENTIAL-BYTES-SENTINEL' }))
          await f.run(0, 0, () => f.db.mcpOAuthSecret.update({ where: { ref }, data: encrypted }))
        } finally { held.release.resolve() }
        await refusal
        assert.equal(held.effects(), 1)
        const current = await f.run(0, 0, async () => assertOriginalMcpCredentialUse(await capture()))
        assert.equal(current.credentialMintId, before.credentialMintId)
        assert.notEqual(current.credentialEpoch, before.credentialEpoch)
      })
      await t.test('replacing the selected pointer refuses the held completion rather than following its new ref', async () => {
        const held = provider(), use = await f.run(0, 0, capture)
        const work = f.run(0, 0, async () => (await (await fetchWith(use, held.fetchImpl))(
          'https://93.184.216.34/mcp')).json())
        const refusal = assert.rejects(work, TeamScopeError)
        try {
          await Promise.race([held.reached.promise, work])
          const replacement = await f.run(0, 0, () => store.put({ accessToken: 'NEW-MINT-POINTER-SENTINEL' }))
          await f.run(0, 0, () => f.db.mcpServerInstance.update({ where: { id: instance.id },
            data: { credentialRef: replacement } }))
        } finally { held.release.resolve() }
        await refusal
        await f.run(0, 0, () => f.db.mcpServerInstance.update({ where: { id: instance.id },
          data: { credentialRef: ref } }))
        await f.run(0, 0, () => assert.rejects(assertOriginalMcpCredentialUse(use), TeamScopeError))
      })
      await t.test('retained JSON and stream bytes require the captured original epoch at consumption', async () => {
        await f.run(0, 0, async () => {
          const use = await capture()
          const fetch = await fetchWith(use, async () => Response.json({ sentinel: 'RETAINED-OLD-EPOCH-SENTINEL' }))
          const response = await fetch('https://93.184.216.34/mcp')
          const clone = response.clone()
          const encrypted = encryptWithKeyRing(toEncryptionKeyRing(encryption), AT_REST_SECRET_PURPOSE.mcpOauth,
            JSON.stringify({ accessToken: 'SECOND-BYTES-EPOCH-SENTINEL' }))
          await f.db.mcpOAuthSecret.update({ where: { ref }, data: encrypted })
          await assert.rejects(response.json(), TeamScopeError)
          await assert.rejects(clone.body!.getReader().read(), TeamScopeError)
        })
      })
      await t.test('retiring the original human SID refuses a held provider even while a new session exists', async () => {
        const held = provider(), use = await f.run(0, 0, capture)
        const work = f.run(0, 0, async () => (await (await fetchWith(use, held.fetchImpl))(
          'https://93.184.216.34/mcp')).json())
        const refusal = assert.rejects(work, TeamScopeError)
        try {
          await Promise.race([held.reached.promise, work])
          await f.makeSession(0, 0)
          await f.fixture.authSession.update({ where: { id: f.sessionFor(0, 0) }, data: { revokedAt: new Date() } })
        } finally { held.release.resolve() }
        await refusal
      })
    } finally {
      await f.fixture.mcpServerInstance.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpCatalogEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpOAuthSecret.deleteMany({ where: { organizationId: own.organizationId } })
    }
  }))

test('actual claimed private execution owns its credential use and refuses held parent or receipt retirement',
  { timeout: 180_000 }, async (t) => {
    const f = await notificationWorkerFixture()
    const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const store = createPgSecretStore(f.db, encryption)
    const userId = f.author.userId
    try {
      const ref = await f.run(() => store.put({ accessToken: 'PRIVATE-CLAIM-CREDENTIAL-SENTINEL' }))
      const entry = await f.run(() => f.db.mcpCatalogEntry.create({ data: { ...own,
        dataKind: 'TEAM_CATALOG_ENTRY', ownerUserId: userId, createdBy: userId, name: `claim-use-${randomUUID()}`,
        label: 'Original private job proof', description: 'Private fixture', protocol: 'http', authMethod: 'bearer',
        authConfig: { method: 'bearer' }, status: 'published', visibility: 'private',
        defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
      } }))
      const instance = await f.run(() => f.db.mcpServerInstance.create({ data: { ...own,
        catalogEntryId: entry.id, scopeType: 'user', scopeId: userId, credentialRef: ref,
        installedBy: userId, lifecycleState: 'active',
      } }))
      const agent = await f.run(() => f.db.agent.create({ data: { ...own, name: 'Original private execution',
        agentKind: 'personal_assistant', ownerUserId: userId, visibility: 'private',
        delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only', systemManaged: true } }))
      const channel = await f.run(() => f.db.channel.create({ data: { ...own, projectId: f.project.id,
        label: 'Original private room', slug: randomUUID(), type: 'dm', visibility: 'private',
        systemChannelType: 'personal_assistant', dmKey: `pa:${own.organizationId}:${userId}` } }))
      await f.run(() => f.db.channelMember.create({ data: { ...own, channelId: channel.id, userId } }))
      await f.run(() => f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id,
        principalUserId: userId } }))
      const thread = await f.run(() => f.db.thread.create({ data: { ...own, channelId: channel.id } }))
      const message = await f.run(() => f.db.message.create({ data: { ...own, threadId: thread.id, userId,
        role: 'user', content: 'Use my original private connection.' } }))
      const seedExecution = () => f.run(async () => {
        const run = await f.db.run.create({ data: { ...own, agentId: agent.id, threadId: thread.id,
          principalUserId: userId, status: 'running', executorToken: randomUUID() } })
        const task = await f.db.task.create({ data: { ...own, agentId: agent.id,
          projectId: f.project.id, runId: run.id } })
        const payload = RunExecuteJobPayloadSchema.strict().parse({
          actorContext: { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
            tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: f.project.id },
            actionContext: { requestId: randomUUID() } },
          agentId: agent.id, messageId: message.id, runId: run.id, taskId: task.id, threadId: thread.id,
        })
        return { run, task, payload }
      })
      await t.test('a genuine original job captures only its authorized private credential and provider bytes', async () => {
        const current = await seedExecution()
        await f.runExecution(current.payload, async () => {
          const execution = await readOriginalMcpExecution()
          const use = await captureOriginalMcpCredentialUse({ instanceId: instance.id, credentialRef: ref })
          assert.equal((await assertOriginalMcpCredentialUse(use)).triggerId, null)
          const fetch = await createOriginalTeamMcpFetch({ originalExecution: execution, originalCredentialUse: use,
            resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => Response.json({ ok: true }) })
          assert.deepEqual(await (await fetch('https://93.184.216.34/mcp')).json(), { ok: true })
          await assert.rejects(captureOriginalMcpCredentialUse({ instanceId: instance.id,
            credentialRef: ref, triggerId: randomUUID() }), TeamScopeError)
        })
      })
      for (const retirement of ['executor_token', 'agent_parent', 'claim_receipt'] as const) {
        await t.test(`held provider ${retirement} retirement refuses the original private completion`, async () => {
          const current = await seedExecution(), held = provider()
          let jobId = ''
          const work = f.runExecution(current.payload, async (id) => {
            jobId = id
            const execution = await readOriginalMcpExecution()
            const use = await captureOriginalMcpCredentialUse({ instanceId: instance.id, credentialRef: ref })
            const fetch = await createOriginalTeamMcpFetch({ originalExecution: execution, originalCredentialUse: use,
              resolveHost: async () => ['93.184.216.34'], fetchImpl: held.fetchImpl })
            return (await fetch('https://93.184.216.34/mcp')).json()
          })
          const refusal = assert.rejects(work)
          try {
            await Promise.race([held.reached.promise, work])
            if (retirement === 'executor_token') {
              await f.fixture.run.update({ where: { id: current.run.id }, data: { executorToken: randomUUID() } })
            }
            if (retirement === 'agent_parent') {
              await f.fixture.agent.update({ where: { id: agent.id }, data: { deletedAt: new Date() } })
            }
            if (retirement === 'claim_receipt') {
              assert.equal((await f.offline.query(`UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
                WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`, [jobId, own.organizationId])).rowCount, 1)
            }
          } finally { held.release.resolve() }
          await refusal
          assert.equal(held.effects(), 1)
          if (retirement === 'agent_parent') await f.fixture.agent.update({ where: { id: agent.id }, data: { deletedAt: null } })
        })
      }
    } finally {
      await f.fixture.mcpServerInstance.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpCatalogEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpOAuthSecret.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.task.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.run.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.message.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.thread.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.channel.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agent.deleteMany({ where: { organizationId: own.organizationId } })
      await f.close()
    }
  })
