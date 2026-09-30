import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createScopedPgPool, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  withAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; CRM PostgreSQL proof cannot skip.`)
  return value
}
const upload = { kind: 'upload', filename: 'own.csv', hash: 'a'.repeat(64),
  pageId: null, versionId: null, savedAt: null, native: false }

test('CRM and imports use the original Team and human with actual restricted PostgreSQL', async (t) => {
  const runtime = new URL(required('DATABASE_URL')), migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `CRM proof ${randomUUID()}` } })
  const humans = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@crm-isolation.invalid`, displayName: 'Local fixture',
  } })))
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name,
    organizationId: org.id } })))
  const identity = (proof: number) => ({ human: humans[proof === 1 ? 1 : 0]!, team: teams[proof === 2 ? 1 : 0]! })
  const sessions = await Promise.all([0, 1, 2, 3].map((proof) => {
    const { human, team } = identity(proof)
    return fixture.authSession.create({ data: { id: randomUUID(), userId: human.id, selectedOrganizationId: org.id,
      selectedTeamId: team.id } })
  }))
  for (const proof of [0, 1, 2, 3]) {
    const { human, team } = identity(proof)
    await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
      (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,
       provider_id,evidence_digest,expires_at)
      VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
    sessions[proof]!.id, human.id, org.id, team.id, 'b'.repeat(64))
  }
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1 || proof === 2 || proof === 3)
    const { human, team } = identity(proof)
    return { organizationId: org.id, teamId: team.id, principalId: human.id, principalKind: 'user',
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), body)
  const db = getPrismaClient({ connectionLimit: 1 }), native = createScopedPgPool(runtime.toString(), { max: 1 })
  const connections: string[] = [], runs: string[] = [], items: string[] = [], links: string[] = [],
    batches: string[] = []
  const authorities: { id: string; updatedAt: Date }[] = [], projects: string[] = []
  const batchData = (proof: number) => {
    const { human, team } = identity(proof), authority = authorities[proof === 2 ? 1 : 0]!
    return { organizationId: org.id, teamId: team.id, ownerSubject: human.id,
      authorityId: authority.id, authorityUpdatedAt: authority.updatedAt, provider: 'deepcrm' as const,
      source: upload, sourceHash: upload.hash, stagingCiphertext: 'owned fixture ciphertext',
      expiresAt: new Date(Date.now() + 60_000) }
  }
  try {
    await t.test('each Team creates its own connection, portal run and exact provider identities', async () => {
      for (const proof of [0, 2]) await scoped(proof, async () => {
        const { human, team } = identity(proof)
        const project = await db.project.create({ data: { organizationId: org.id, name: 'Own CRM source' } })
        projects.push(project.id)
        const secret = await db.mcpOAuthSecret.create({ data: {
          ref: `fixture_${randomUUID()}`, ciphertext: 'fixture cipher', iv: 'fixture iv', authTag: 'fixture tag',
        } })
        const connection = await db.hubspotSyncConnection.upsert({ where: { organizationId_teamId: {
          organizationId: org.id, teamId: team.id,
        } }, create: { organizationId: org.id, teamId: team.id, portalId: 'same remote portal',
          connectionRef: secret.ref, config: { groups: {} } }, update: {} })
        connections.push(connection.id)
        const run = await db.hubspotSyncRun.create({ data: { connectionId: connection.id, requesterUserId: human.id,
          portalId: connection.portalId, config: { groups: {} }, cursor: { companies: { after: null } },
            state: 'review' } })
        runs.push(run.id)
        const item = await db.hubspotSyncItem.create({ data: { runId: run.id, objectGroup: 'companies',
          sourceSide: 'deepcrm', sourceId: project.id, sourceStamp: 'provider stamp', candidateIds: [randomUUID()] } })
        items.push(item.id)
        const link = await db.hubspotSyncLink.create({ data: { connectionId: connection.id, objectGroup: 'companies',
          hubspotId: 'same remote record', deepcrmId: project.id, baseline: { hashes: {} } } })
        links.push(link.id)
        const authority = await db.commsCrmAuthority.create({ data: { organizationId: org.id, teamId: team.id,
          provider: 'deepcrm', connectionRef: secret.ref } })
        authorities.push(authority)
        assert.equal(run.teamId, team.id)
        assert.equal(item.organizationId, org.id)
        assert.equal(link.teamId, team.id)
      })
      await scoped(0, async () => {
        await db.hubspotSyncItem.update({ where: { id: items[0]! }, data: {
          sourceId: projects[1]!, targetId: projects[1]!, candidateIds: [projects[1]!],
          decision: { action: 'link', targetId: projects[1]!, sourceStamp: 'x', targetStamp: 'y' },
        } })
        await db.hubspotSyncLink.update({ where: { id: links[0]! }, data: { deepcrmId: projects[1]! } })
        assert.equal(await db.project.findUnique({ where: { id: projects[1]! } }), null)
      })
    })
    await t.test('known sibling Team IDs reveal no connection, run, item, link or native mutation', async () => {
      await scoped(2, async () => {
        for (const [table, id] of [['hubspot_sync_connections', connections[0]!], ['hubspot_sync_runs', runs[0]!],
          ['hubspot_sync_items', items[0]!], ['hubspot_sync_links', links[0]!]]) {
          assert.equal((await native.query(`SELECT id FROM ${table} WHERE id=$1::uuid`, [id])).rowCount, 0)
          assert.equal((await native.query(`DELETE FROM ${table} WHERE id=$1::uuid`, [id])).rowCount, 0)
        }
        await assert.rejects(db.hubspotSyncItem.create({ data: { runId: runs[0]!, objectGroup: 'contacts',
          sourceSide: 'hubspot', sourceId: 'remote', sourceStamp: 's' } }))
        await assert.rejects(db.hubspotSyncRun.create({ data: { connectionId: connections[0]!,
          requesterUserId: humans[0]!.id,
          portalId: 'same remote portal', state: 'stopped', config: {}, cursor: {} } }))
      })
    })
    await t.test('active runs retain parents and sealed predecessors do not block', async () => {
      await scoped(0, async () => {
        await assert.rejects(db.hubspotSyncRun.create({ data: { connectionId: connections[0]!,
          requesterUserId: humans[0]!.id,
          portalId: 'same remote portal', state: 'review', config: {}, cursor: {} } }))
        await assert.rejects(db.hubspotSyncRun.update({ where: { id: runs[0]! }, data: { portalId: 'other portal' } }))
        await assert.rejects(db.hubspotSyncItem.update({ where: { id: items[0]! }, data: { runId: runs[1]! } }))
      })
      const sealed = await fixture.hubspotSyncLink.create({ data: { connectionId: connections[0]!,
        objectGroup: 'contacts',
        hubspotId: 'sealed remote', deepcrmId: randomUUID(), baseline: {} } })
      await scoped(0, async () => {
        await db.hubspotSyncLink.create({ data: { connectionId: connections[0]!, objectGroup: 'contacts',
          hubspotId: 'sealed remote', deepcrmId: randomUUID(), baseline: {} } })
        await assert.rejects(db.hubspotSyncConnection.delete({ where: { id: connections[0]! } }))
      })
      assert.equal((await fixture.hubspotSyncLink.findUniqueOrThrow({ where: { id: sealed.id } })).isolationState,
        'sealed')
    })
    await t.test('staged imports and row receipts are private to each original person and Team', async () => {
      for (const proof of [0, 1, 2]) await scoped(proof, async () => {
        const batch = await db.commsCustomerImportBatch.create({ data: { ...batchData(proof), stagingPresent: false } })
        assert.equal(batch.stagingPresent, true)
        batches.push(batch.id)
        const row = await db.commsCustomerImportRow.create({ data: { batchId: batch.id, ordinal: 1,
          outcome: 'pending', idempotencyKey: `own:${randomUUID()}`, recordKey: { provider: 'deepcrm', orgId: org.id,
            teamId: identity(proof).team.id, recordId: projects[1]! } } })
        assert.equal(batch.teamId, identity(proof).team.id)
        assert.equal(row.organizationId, org.id)
        const wiped = await db.commsCustomerImportBatch.update({ where: { id: batch.id },
          data: { stagingCiphertext: null, stagingPresent: true } })
        assert.equal(wiped.stagingPresent, false)
        await assert.rejects(db.commsCustomerImportRow.create({ data: { batchId: batch.id, ordinal: 2,
          outcome: 'pending', idempotencyKey: `wrong:${randomUUID()}`, recordKey: {
            provider: 'deepcrm', orgId: org.id, teamId: teams[proof === 2 ? 0 : 1]!.id, recordId: 'remote',
          } } }))
      })
      for (const proof of [1, 2]) await scoped(proof, async () => {
        assert.equal(await db.commsCustomerImportBatch.findUnique({ where: { id: batches[0]! } }), null)
        assert.equal(await db.commsCustomerImportRow.count({ where: { batchId: batches[0]! } }), 0)
        assert.equal((await native.query(
          'UPDATE comms_customer_import_batches SET staging_ciphertext=$1 WHERE id=$2::uuid',
          ['foreign overwrite', batches[0]!])).rowCount, 0)
        await assert.rejects(db.commsCustomerImportRow.create({ data: { batchId: batches[0]!, ordinal: 2,
          outcome: 'pending', idempotencyKey: `foreign:${randomUUID()}` } }))
      })
      await scoped(1, async () => {
        await assert.rejects(db.commsCustomerImportBatch.create({ data: { ...batchData(1),
          ownerSubject: humans[0]!.id } }))
      })
      await scoped(0, async () => {
        await assert.rejects(db.commsCustomerImportBatch.update({ where: { id: batches[0]! },
          data: { sourceHash: 'b'.repeat(64) } }))
        await assert.rejects(db.commsCustomerImportBatch.create({ data: { ...batchData(0), source: { ...upload,
          pageId: projects[1]! } } }))
      })
    })
    await t.test('document staging pins exact bytes and refuses foreign or retained private sources', async () => {
      await scoped(0, async () => {
        const space = await db.knowledgeSpace.create({ data: { organizationId: org.id, projectId: projects[0]!,
          name: 'Own file space', createdBy: humans[0]!.id } })
        const page = await db.knowledgePage.create({ data: { organizationId: org.id, projectId: projects[0]!,
          spaceId: space.id,
          title: 'Own CSV', kind: 'file', createdBy: humans[0]!.id } })
        const attachment = await db.attachment.create({ data: { organizationId: org.id, knowledgePageId: page.id,
          uploaderId: humans[0]!.id, kind: 'file', mime: 'text/csv', filename: 'own.csv', sizeBytes: 4n,
          storageKey: `fixture/${randomUUID()}` } })
        const version = await db.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
          attachmentId: attachment.id, authorType: 'user', authorId: humans[0]!.id } })
        const fingerprint = createHash('sha256').update(JSON.stringify({ id: attachment.id,
          storageKey: attachment.storageKey,
          contentDigest: attachment.contentDigest, contentByteLength: attachment.contentByteLength,
          sizeBytes: String(attachment.sizeBytes), createdAt: attachment.createdAt.toISOString() })).digest('hex')
        const data = { ...batchData(0), source: { ...upload, kind: 'document', pageId: page.id, versionId: version.id },
          sourceAttachmentId: attachment.id, sourceAttachmentFingerprint: fingerprint }
        const batch = await db.commsCustomerImportBatch.create({ data })
        assert.equal(batch.sourcePageId, page.id)
        assert.equal(batch.sourceVersionId, version.id)
        await assert.rejects(db.commsCustomerImportBatch.create({ data: { ...data,
          sourceAttachmentFingerprint: 'wrong' } }))
        await assert.rejects(db.commsCustomerImportBatch.create({ data: { ...data, sourceVersionId: randomUUID() } }))
        await db.knowledgePageVersionBasisScope.create({ data: { organizationId: org.id,
          versionId: version.id, scopeType: 'user', scopeId: humans[0]!.id } })
        assert.equal(await db.commsCustomerImportBatch.findUnique({ where: { id: batch.id } }), null)
        await assert.rejects(db.commsCustomerImportBatch.create({ data }))
      })
    })
    await t.test('authority changes invalidate staged content without blocking management or granting another owner',
      async () => {
      await scoped(0, async () => {
        await db.commsCrmAuthority.update({ where: { id: authorities[0]!.id },
          data: { displayNameAttribute: 'changed' } })
        assert.equal(await db.commsCustomerImportBatch.findUnique({ where: { id: batches[0]! } }), null)
        assert.equal(await db.commsCustomerImportRow.count({ where: { batchId: batches[0]! } }), 0)
      })
    })
    await t.test('prepared consent keeps original SID and refuses historical or rewritten receipts', async () => {
      let originalBinding = ''
      await scoped(0, async () => {
        const agent = await db.agent.create({ data: { organizationId: org.id, name: 'Owned local agent',
          ownerUserId: humans[0]!.id } })
        const host = await db.localInferenceHost.create({ data: { organizationId: org.id,
          custodianUserId: humans[0]!.id,
          transport: 'desktop', displayLabel: 'Owned test host', publicKey: 'fixture public key',
          publicKeyFingerprint: createHash('sha256').update(randomUUID()).digest('hex') } })
        const data = { organizationId: org.id, agentId: agent.id, hostId: host.id, modelName: 'fixture',
          manifestDigest: 'a'.repeat(64), capabilitySnapshot: {}, numCtx: 1024, agentEditRevision: agent.updatedAt,
          preparedEditorUserId: humans[0]!.id, preparedEditorTokenVersion: 0, policyVersion: 1 }
        const binding = await db.agentLocalInferenceBinding.create({ data })
        assert.equal(binding.preparedEditorSessionId, sessions[0]!.id)
        assert.equal(binding.preparedEditorScopeGeneration, 0n)
        originalBinding = binding.id
        await assert.rejects(db.agentLocalInferenceBinding.create({ data: { ...data,
          preparedEditorSessionId: sessions[2]!.id } }))
        await assert.rejects(db.agentLocalInferenceBinding.update({ where: { id: binding.id },
          data: { preparedEditorSessionId: sessions[1]!.id } }))
        const historic = await fixture.agentLocalInferenceBinding.create({ data: { ...data,
          teamId: teams[0]!.id, isolationState: 'active' } })
        await assert.rejects(db.agentLocalInferenceBinding.update({ where: { id: historic.id },
          data: { status: 'active' } }))
      })
      await scoped(3, async () => {
        await assert.rejects(db.agentLocalInferenceBinding.update({ where: { id: originalBinding },
          data: { status: 'active' } }))
      })
      await scoped(0, async () => {
        await db.agentLocalInferenceBinding.update({ where: { id: originalBinding }, data: { status: 'active' } })
      })
    })
  } finally {
    await native.end()
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
