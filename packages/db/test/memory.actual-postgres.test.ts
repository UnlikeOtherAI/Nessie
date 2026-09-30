import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import {
  createScopedPgPool, createTeamScopeAdmitter, withAdmittedTeamScope, withScopedPgTransaction,
  refreshAdmittedTeamScope, requireAdmittedTeamScope,
  type TeamScopeAdmission,
} from '../dist/index.js'
import { searchAndLogThoughts } from '../../memory/src/search.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; this restricted PostgreSQL suite cannot skip.`)
  return value
}

test('memory native transactions retain positive results and exact resource privacy', async (t) => {
  const runtimeUrl = required('DATABASE_URL')
  const migrationUrl = required('MIGRATION_DATABASE_URL')
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(new URL(runtimeUrl).username.startsWith(prefix))
  assert.ok(new URL(migrationUrl).username.startsWith(prefix))
  assert.match(new URL(runtimeUrl).pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(new URL(runtimeUrl).pathname, new URL(migrationUrl).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Memory ${randomUUID()}` } })
  const [human, extra] = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@memory.invalid`, displayName: 'Local fixture',
  } })))
  assert.ok(human && extra)
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { organizationId: org.id, name } })))
  const projects = await Promise.all(teams.map((team) => fixture.project.create({ data: {
    name: `Memory ${team.name}`, organizationId: org.id, teamId: team.id, isolationState: 'active',
  } })))
  const sessions = await Promise.all(teams.map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })))
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1)
    return { organizationId: org.id, teamId: teams[proof]!.id, principalId: human.id, principalKind: 'user',
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const pool = createScopedPgPool(runtimeUrl, { max: 1 })
  const marker = `isolationmemory${randomUUID().replaceAll('-', '')}`
  const ids: string[] = []
  const modelClient = { embed: async () => { throw new Error('Lexical recall must not call inference.') },
    chatJson: async () => ({}), embeddingModel: 'fixture' }
  try {
    for (const proof of [0, 1]) {
      const scope = await admitter.admit(proof)
      await withAdmittedTeamScope(scope, async () => {
        const inserted = await pool.query(`INSERT INTO thoughts(id,content,content_hash,owner_type,owner_id,
          audience_type,audience_id,organization_id,team_id,project_id,visibility,created_at,updated_at)
          VALUES(gen_random_uuid(),$1,$2,'user',$3,'team',$4::uuid,$5::uuid,$4::uuid,$6::uuid,'team',now(),now()) RETURNING id`,
        [`${marker} ${teams[proof]!.name}`, randomUUID(), human.id, scope.teamId, org.id, projects[proof]!.id])
        ids.push(inserted.rows[0].id as string)
      })
    }
    await t.test('real memory search returns own row and persists scoped recall on pool1', async () => {
      for (const proof of [0, 1]) {
        const scope = await admitter.admit(proof)
        await withAdmittedTeamScope(scope, async () => {
          const input = { query: marker, mode: 'lexical' as const, threshold: 0, organizationId: org.id,
            userId: human.id, outputAudienceType: 'team' as const, outputAudienceId: scope.teamId }
          const results = await searchAndLogThoughts(input, { pool, modelClient })
          assert.deepEqual(results.map((r) => r.id), [ids[proof]])
          assert.ok(results[0]?.recallId)
          const recall = await pool.query('SELECT thought_id,team_id FROM thought_recalls WHERE id=$1::uuid', [results[0]!.recallId])
          assert.deepEqual(recall.rows, [{ thought_id: ids[proof], team_id: scope.teamId }])
          await withScopedPgTransaction(pool, scope, async (client) => {
            const before = await client.query('SELECT pg_current_xact_id()::text AS xid')
            await searchAndLogThoughts(input, { pool, modelClient })
            const after = await client.query('SELECT pg_current_xact_id()::text AS xid')
            assert.equal(before.rows[0].xid, after.rows[0].xid)
          })
        })
      }
    })
    await t.test('private channel audiences never expand to another recipient constellation', async () => {
      const scope = await admitter.admit(0)
      await withAdmittedTeamScope(scope, async () => {
        const channels: string[] = []
        for (const label of ['source', 'destination']) {
          const row = await pool.query(`INSERT INTO channels(id,label,slug,visibility,organization_id,team_id,project_id,created_at,updated_at)
            VALUES(gen_random_uuid(),$1,$2,'private',$3::uuid,$4::uuid,$5::uuid,now(),now()) RETURNING id`,
          [label, randomUUID(), org.id, scope.teamId, projects[0]!.id])
          channels.push(row.rows[0].id as string)
        }
        for (const [channel, user] of [[channels[0], human.id], [channels[1], human.id], [channels[1], extra.id]]) {
          await pool.query('INSERT INTO channel_members(id,channel_id,user_id) VALUES(gen_random_uuid(),$1::uuid,$2::uuid)', [channel, user])
        }
        const privateMarker = `private${marker}`
        const inserted = await pool.query(`INSERT INTO thoughts(id,content,content_hash,owner_type,owner_id,
          audience_type,audience_id,organization_id,channel_id,visibility,created_at,updated_at)
          VALUES(gen_random_uuid(),$1,$2,'user',$3,'channel',$4::uuid,$5::uuid,$4::uuid,'channel',now(),now()) RETURNING id`,
        [privateMarker, randomUUID(), human.id, channels[0], org.id])
        const input = { query: privateMarker, mode: 'lexical' as const, threshold: 0, organizationId: org.id,
          userId: human.id, outputAudienceType: 'channel' as const }
        assert.deepEqual((await searchAndLogThoughts({ ...input, outputAudienceId: channels[0]! }, { pool, modelClient }))
          .map((r) => r.id), [inserted.rows[0].id])
        assert.equal((await searchAndLogThoughts({ ...input, outputAudienceId: channels[1]! }, { pool, modelClient })).length, 0)
        assert.equal((await searchAndLogThoughts({ ...input, outputAudienceId: channels[0]!, userId: extra.id },
          { pool, modelClient })).length, 0)
        assert.equal((await searchAndLogThoughts({ ...input, outputAudienceType: 'team', outputAudienceId: teams[1]!.id },
          { pool, modelClient })).length, 0)
        await assert.rejects(pool.query('SELECT user_id FROM team_members'), { code: '42501' })
        await assert.rejects(pool.query('SELECT user_id FROM organization_members'), { code: '42501' })
      })
    })
    await t.test('model IO has no pinned transaction and fresh admission survives original expiry', async () => {
      let finished = false
      const short = createTeamScopeAdmitter({ verify: async (proof) => {
        const original = await admitter.admit(proof)
        return { ...original, expiresAt: Date.now() + (finished ? 30_000 : 40) }
      } })
      const scope = await short.admit(0)
      await withAdmittedTeamScope(scope, async () => {
        const results = await searchAndLogThoughts({ query: marker, threshold: 0, organizationId: org.id,
          userId: human.id, outputAudienceType: 'team', outputAudienceId: scope.teamId,
        }, { pool, modelClient: { ...modelClient, embed: async () => {
          // Renewal refuses inside any pinned driver transaction. It must succeed during inference.
          await refreshAdmittedTeamScope(requireAdmittedTeamScope())
          await new Promise((resolve) => setTimeout(resolve, 70))
          finished = true
          return [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
        } } })
        assert.deepEqual(results.map((r) => r.id), [ids[0]])
        assert.ok(results[0]?.recallId)
      })
    })
    await t.test('revocation during model IO refuses persistence on the original team', async () => {
      const scope = await admitter.admit(0)
      await withAdmittedTeamScope(scope, async () => {
        const before = await pool.query('SELECT count(*)::int AS count FROM thought_recalls')
        try {
          await assert.rejects(searchAndLogThoughts({ query: marker, threshold: 0, organizationId: org.id,
            userId: human.id, outputAudienceType: 'team', outputAudienceId: scope.teamId,
          }, { pool, modelClient: { ...modelClient, embed: async () => {
            await fixture.authSession.update({ where: { id: sessions[0]!.id }, data: { scopeGeneration: 1n } })
            return [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
          } } }))
        } finally {
          await fixture.authSession.update({ where: { id: sessions[0]!.id }, data: { scopeGeneration: 0n } })
        }
        const after = await pool.query('SELECT count(*)::int AS count FROM thought_recalls')
        assert.equal(before.rows[0].count, after.rows[0].count)
      })
    })
  } finally {
    await pool.end()
    await fixture.$disconnect()
  }
})
