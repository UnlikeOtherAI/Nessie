import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { Client } from 'pg'
import {
  assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, createAuthControlAdmitter,
  createScopedPgPool, createTeamScopeAdmitter, getAuthControl, withAdmittedTeamScope,
  type OriginalMcpCredentialUse,
} from '../src/index.js'
import { createMaintenanceFixture } from './helpers/maintenance-fixture.js'

test('MCP recovery follows the original selected credential mint and immutable bytes epoch', async (t) => {
  const f = await createMaintenanceFixture()
  const native = createScopedPgPool(process.env.DATABASE_URL!, { max: 1 })
  for (const human of f.humans) await f.fixture.organizationMember.create({ data: {
    organizationId: f.org.id, userId: human.id, role: 'admin',
  } })
  for (const [human, team] of [[f.humans[0]!, f.teams[0]!], [f.humans[1]!, f.teams[0]!],
    [f.humans[0]!, f.teams[1]!]]) await f.fixture.teamMember.create({ data: {
    userId: human!.id, teamId: team!.id, role: 'admin',
  } })
  const control = (proof: number) => createAuthControlAdmitter({ verify: async () => ({
    kind: 'interactive_session', issuerId: 'nessie.session.v1', authorityKind: 'human_session',
    authorityRef: f.sessions[proof]!.id, authorityFence: '0', organizationId: f.org.id,
    teamId: f.identity(proof).team.id, principalKind: 'user', principalId: f.identity(proof).human.id,
    subjectVersion: '0', externalOrganizationId: null, externalTeamId: null,
    evidenceDigest: 'b'.repeat(64), expiresAt: Date.now()+30_000,
  }) }).admit('fixed original fixture verifier')
  const mint = () => f.db.mcpOAuthSecret.create({ data: { ref: `secret_mcp_${randomUUID()}`,
    ciphertext: 'own encrypted fixture bytes', iv: 'own iv', authTag: 'own authentication tag' } })
  const catalog = (isPublic: boolean) => f.db.mcpCatalogEntry.create({ data: {
    organizationId: f.org.id, name: `Original recovery ${randomUUID()}`, label: 'Own connector',
    description: 'Owned PostgreSQL proof', protocol: 'http', authMethod: 'api_key',
    authConfig: { method: 'api_key', headerName: 'X-API-Key', valuePrefix: '' },
    defaultTransportConfig: { transport: 'http', url: 'https://example.invalid/mcp' },
    ownerUserId: f.humans[0]!.id, createdBy: f.humans[0]!.id,
    visibility: isPublic ? 'public' : 'private', status: isPublic ? 'published' : 'draft',
  } })
  const personal = () => f.scoped(0, async () => {
    const c = await catalog(false), secret = await mint()
    const instance = await f.db.mcpServerInstance.create({ data: { catalogEntryId: c.id,
      organizationId: f.org.id, scopeType: 'user', scopeId: f.humans[0]!.id,
      credentialRef: secret.ref, installedBy: f.humans[0]!.id } })
    const use = await captureOriginalMcpCredentialUse(f.db, { instanceId: instance.id, credentialRef: secret.ref })
    return { secret, instance, use }
  })
  const recordFailure = (use: OriginalMcpCredentialUse) => f.db.mcpCredentialFailure.create({ data: {
    instanceId: use.instanceId, credentialRef: use.credentialRef, useReceiptId: use.useReceiptId,
  } })
  let home: Awaited<ReturnType<typeof personal>>, sharedId = '', sharedRef = ''
  let firstFailureId = '', refreshedUse: OriginalMcpCredentialUse
  try {
    await t.test('only a real original mint and selected personal pointer can capture and record a rejection', async () => {
      home = await personal()
      await f.scoped(0, async () => {
        assert.equal(home.use.credentialMintId, home.secret.credentialMintId)
        assert.equal(home.use.credentialEpoch, home.secret.credentialEpoch)
        assert.equal(home.use.triggerId, null)
        await assertOriginalMcpCredentialUse(f.db, home.use)
        const failure = await recordFailure(home.use)
        firstFailureId = failure.id
        assert.equal(failure.teamId, f.teams[0]!.id)
        assert.equal(failure.effectiveUserId, f.humans[0]!.id)
        assert.equal(failure.originalAuthorityRef, f.sessions[0]!.id)
        assert.equal(failure.credentialMintId, home.use.credentialMintId)
        assert.equal(failure.credentialEpoch, home.use.credentialEpoch)
        await assert.rejects(captureOriginalMcpCredentialUse(f.db, {
          instanceId: home.instance.id, credentialRef: `secret_mcp_${randomUUID()}`,
        }))
        await assert.rejects(f.db.mcpCredentialFailure.create({ data: {
          instanceId: home.instance.id, credentialRef: home.secret.ref,
        } }))
        await assert.rejects(f.db.mcpCredentialFailure.update({ where: { id: failure.id },
          data: { failedAt: new Date(0) } }))
      })
    })
    await t.test('copied brands, a replacement SID, peer administrators and sibling Teams cannot adopt a use', async () => {
      await f.scoped(0, async () => assert.rejects(assertOriginalMcpCredentialUse(f.db,
        { ...home.use } as OriginalMcpCredentialUse)))
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.mcpCredentialFailure.findUnique({ where: { id: firstFailureId } }), null)
        assert.equal((await native.query('SELECT id FROM mcp_credential_failures WHERE id=$1', [firstFailureId])).rowCount, 0)
        assert.equal((await native.query('DELETE FROM mcp_credential_failures WHERE id=$1', [firstFailureId])).rowCount, 0)
        await assert.rejects(native.query('SELECT security.assert_original_mcp_credential_use($1::uuid)',
          [home.use.useReceiptId]))
        await assert.rejects(recordFailure(home.use))
      })
      const session = await f.fixture.authSession.create({ data: { id: randomUUID(), userId: f.humans[0]!.id,
        selectedOrganizationId: f.org.id, selectedTeamId: f.teams[0]!.id } })
      await f.fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
        (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
      session.id, f.humans[0]!.id, f.org.id, f.teams[0]!.id, 'b'.repeat(64))
      const scope = await createTeamScopeAdmitter({ verify: async () => ({ organizationId: f.org.id,
        teamId: f.teams[0]!.id, principalKind: 'user', principalId: f.humans[0]!.id, subjectVersion: '0',
        authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
        externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now()+30_000 }) }).admit(null)
      await withAdmittedTeamScope(scope, async () => assert.rejects(native.query(
        'SELECT security.assert_original_mcp_credential_use($1::uuid)', [home.use.useReceiptId])))
    })
    await t.test('a user override on a shared instance remains private and wins actual selection', async () => {
      await f.scoped(0, async () => {
        const c = await catalog(true)
        const shared = await f.db.mcpServerInstance.create({ data: { catalogEntryId: c.id,
          organizationId: f.org.id, scopeType: 'team', scopeId: f.teams[0]!.id, installedBy: f.humans[0]!.id } })
        sharedId = shared.id
        await f.db.mcpServerCredentialOverride.create({ data: { instanceId: sharedId,
          principalType: 'user', principalId: f.humans[0]!.id, credentialRef: home.secret.ref } })
        const use = await captureOriginalMcpCredentialUse(f.db,
          { instanceId: sharedId, credentialRef: home.secret.ref })
        await recordFailure(use)
        const secret = await mint(); sharedRef = secret.ref
        await f.db.mcpServerInstance.update({ where: { id: sharedId }, data: { credentialRef: sharedRef } })
        await assert.rejects(captureOriginalMcpCredentialUse(f.db, { instanceId: sharedId, credentialRef: sharedRef }))
      })
      await f.scoped(1, async () => {
        assert.ok(await f.db.mcpServerInstance.findUnique({ where: { id: sharedId } }))
        assert.equal(await f.db.mcpCredentialFailure.findFirst({ where: { instanceId: sharedId } }), null)
        await assert.rejects(captureOriginalMcpCredentialUse(f.db,
          { instanceId: sharedId, credentialRef: home.secret.ref }))
        await assert.rejects(captureOriginalMcpCredentialUse(f.db, { instanceId: sharedId, credentialRef: sharedRef }))
      })
    })
    await t.test('an actual approved API-key placement permits shared use only inside its original Team', async () => {
      assert.deepEqual(await getAuthControl().publishMcpApiKeySecret(await control(0), {
        secretRef: sharedRef, instanceId: sharedId,
      }), { published: true })
      await f.scoped(1, async () => {
        const use = await captureOriginalMcpCredentialUse(f.db, { instanceId: sharedId, credentialRef: sharedRef })
        await assertOriginalMcpCredentialUse(f.db, use)
        const failure = await recordFailure(use)
        assert.equal(failure.effectiveUserId, f.humans[1]!.id)
      })
      await f.scoped(0, async () => {
        assert.ok(await f.db.mcpCredentialFailure.findFirst({ where: {
          instanceId: sharedId, credentialRef: sharedRef } }))
        await assert.rejects(captureOriginalMcpCredentialUse(f.db, { instanceId: sharedId, credentialRef: sharedRef }))
      })
      await f.scoped(2, async () => assert.rejects(captureOriginalMcpCredentialUse(f.db,
        { instanceId: sharedId, credentialRef: sharedRef })))
    })
    await t.test('refresh changes only the bytes epoch and cannot rewrite or poison an earlier rejection', async () => {
      await f.scoped(0, async () => {
        const current = await f.db.mcpOAuthSecret.update({ where: { ref: home.secret.ref },
          data: { ciphertext: 'own refreshed encrypted fixture bytes' } })
        assert.equal(current.credentialMintId, home.use.credentialMintId)
        assert.notEqual(current.credentialEpoch, home.use.credentialEpoch)
        await assert.rejects(assertOriginalMcpCredentialUse(f.db, home.use))
        await assert.rejects(recordFailure(home.use))
        assert.ok(await f.db.mcpCredentialFailure.findUnique({ where: { id: firstFailureId } }))
        refreshedUse = await captureOriginalMcpCredentialUse(f.db,
          { instanceId: home.instance.id, credentialRef: home.secret.ref })
        const newer = await recordFailure(refreshedUse)
        assert.notEqual(newer.id, firstFailureId)
        assert.notEqual(newer.credentialEpoch, home.use.credentialEpoch)
        assert.equal(newer.credentialMintId, home.use.credentialMintId)
        await assert.rejects(f.db.mcpOAuthSecret.update({ where: { ref: home.secret.ref },
          data: { credentialEpoch: home.use.credentialEpoch } }))
      })
      await f.scoped(1, async () => assert.equal(await f.db.mcpCredentialFailure.findUnique({
        where: { id: firstFailureId } }), null))
    })
    await t.test('deleted opaque refs remain reserved and historical unproved mints stay closed', async () => {
      await f.scoped(0, async () => {
        const orphan = await mint()
        await f.db.mcpOAuthSecret.delete({ where: { ref: orphan.ref } })
        await assert.rejects(f.db.mcpOAuthSecret.create({ data: { ref: orphan.ref,
          ciphertext: 'own fixture bytes', iv: 'own iv', authTag: 'own tag' } }))
      })
      const ref = `secret_mcp_${randomUUID()}`
      await f.fixture.mcpOAuthSecret.create({ data: { ref, organizationId: f.org.id, teamId: f.teams[0]!.id,
        ownerUserId: f.humans[0]!.id, credentialAudience: 'private', isolationState: 'active',
        ciphertext: 'owned historical bytes', iv: 'own iv', authTag: 'own tag' } })
      await f.scoped(0, async () => {
        assert.equal(await f.db.mcpOAuthSecret.findUnique({ where: { ref } }), null)
        assert.equal((await native.query('SELECT ref FROM mcp_oauth_secret WHERE ref=$1', [ref])).rowCount, 0)
        await assert.rejects(native.query('SELECT id FROM security.mcp_credential_use_receipts'), { code: '42501' })
        await assert.rejects(native.query('SET ROLE nessie_mcp_execution_projection_owner'), { code: '42501' })
      })
    })
    await t.test('a natural use expiry while waiting on the real Team lock refuses ingress after the wait', async () => {
      const held = await personal()
      await f.fixture.$executeRawUnsafe(`UPDATE security.mcp_credential_use_receipts
        SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1::uuid AND organization_id=$2::uuid`,
      held.use.useReceiptId, f.org.id)
      const lock = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await lock.connect(); await lock.query('BEGIN')
      await lock.query('SELECT pg_advisory_xact_lock(hashtextextended($1,2300))',
        [`nessie.parent.metadata.v1:${f.org.id}:${f.teams[0]!.id}`])
      let pending: Promise<void> | undefined
      try {
        pending = assert.rejects(f.scoped(0, async () => recordFailure(held.use)))
        let waiting = false
        for (let attempt = 0; attempt < 30 && !waiting; attempt += 1) {
          const rows = await f.fixture.$queryRawUnsafe<Array<{ waiting: boolean }>>(`SELECT EXISTS(
            SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'
             AND query LIKE '%mcp_credential_failures%') AS waiting`)
          waiting = rows[0]?.waiting === true
          if (!waiting) await setTimeout(50)
        }
        assert.ok(waiting, 'The real content INSERT must wait on its original Team lock.')
        await setTimeout(2_200)
        await lock.query('COMMIT')
        await pending
        assert.equal(await f.fixture.mcpCredentialFailure.findFirst({ where: {
          useReceiptId: held.use.useReceiptId } }), null)
      } finally { await lock.query('ROLLBACK'); await lock.end(); await pending }
    })
    await t.test('revoking the same original human source refuses a captured receipt', async () => {
      const own = await personal()
      await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
      await assert.rejects(f.scoped(0, async () => assertOriginalMcpCredentialUse(f.db, own.use)))
    })
  } finally { await native.end(); await f.close() }
})
