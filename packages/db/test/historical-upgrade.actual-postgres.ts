import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { Client } from 'pg'
import {
  createScopedPgPool, createTeamScopeAdmitter, getPrismaClient, disconnectPrismaClient, withAdmittedTeamScope,
  type TeamScopeAdmission, writeAuditEntry, verifyAuditChain,
} from '../src/index.js'
import { loadOfflineRegistry, readHistoricalSnapshot } from '../scripts/lineage/snapshot.js'
import { stageHistoricalPreview, applyHistoricalPreview, type HistoricalPreview } from '../scripts/lineage/activation.js'
import { sealOriginalAuditCheckpoint } from '../scripts/lineage/audit-v1.js'
import { parsePreview } from '../scripts/lineage/operator-input.js'
import { type HistoricalSeed } from './helpers/historical-upgrade-seed.js'
import { historicalNativeError } from './helpers/historical-native-error.js'
import { assertOriginalEmptyTaskSource } from './helpers/historical-task-source-regression.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} required; actual historical upgrade proof cannot skip.`)
  return value
}
const hash = (value: string): string => createHash('sha256').update(value).digest('hex')
const opaque = (table: string, id: string): string => `${table}:${hash(JSON.stringify([id]))}`

test('independently seeded pre100 history survives only its proved original Team and private audience', async (t) => {
  const runtimeUrl = new URL(required('DATABASE_URL')), migrationUrl = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(runtimeUrl.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+_upgrade$/)
  assert.equal(runtimeUrl.pathname, migrationUrl.pathname)
  assert.ok(runtimeUrl.username.startsWith(prefix) && migrationUrl.username.startsWith(prefix))
  const seedFile = required('NESSIE_TEST_HISTORICAL_SEED_FILE')
  assert.ok(seedFile.endsWith(`${runtimeUrl.pathname}/historical-seed.json`))
  const seed = JSON.parse(await readFile(seedFile, 'utf8')) as HistoricalSeed
  for (const id of [seed.archivedBoardId, seed.archivedTaskId]) {
    assert.match(id, /^[0-9a-f-]{36}$/, 'Fresh pre100 archived history seed required.')
  }
  assert.ok(seed.tasks, 'Fresh original Task field dictionary seeds required.')
  for (const tag of ['default', 'private', 'nonempty', 'scalar', 'array', 'broken_parent', 'wrong_team']) {
    assert.match(seed.tasks[tag]!, /^[0-9a-f-]{36}$/)
  }
  const fixture = new Client({ connectionString: migrationUrl.toString() })
  const held = new Client({ connectionString: migrationUrl.toString() })
  const native = createScopedPgPool(runtimeUrl.toString(), { max: 1 })
  await fixture.connect(); await held.connect()
  const registry = await loadOfflineRegistry()
  const bytesDigest = hash(JSON.stringify(seed.preserved))
  let batch = '', preview: HistoricalPreview, operatorPreviewFile = ''
  const execute = promisify(execFile)
  const operator = new URL('../scripts/lineage/operator.ts', import.meta.url).pathname
  try {
    await t.test('all five restricted catalogues refuse every offline reader, private receipt and assignment', async () => {
      for (const [url, role] of [[runtimeUrl.toString(), 'nessie_runtime'], ...['AUTH', 'POLICY', 'DISPATCH', 'DESCRIPTOR']
        .map((kind) => [required(`${kind}_CONTROL_DATABASE_URL`), `nessie_${kind.toLowerCase()}_control`])]) {
        const client = new Client({ connectionString: url! }); await client.connect()
        try {
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', [role])).rows[0]?.safe, true)
          await assert.rejects(client.query('SELECT * FROM security.offline_activation_batches'), { code: '42501' })
          await assert.rejects(client.query('SELECT security.offline_begin_activation($1,$1)', [bytesDigest]), { code: '42501' })
          await assert.rejects(client.query('SELECT * FROM security.offline_read_v1_audit_page($1,$2,NULL,NULL,256)',
            [randomUUID(), seed.organizationId]), { code: '42501' })
        } finally { await client.end() }
      }
      const flags = await fixture.query(`SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'
        AND c.relname=ANY($1::text[])`, [[...registry.preservedColumns.keys()]])
      assert.equal(flags.rowCount, registry.preservedColumns.size)
      assert.ok(flags.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity))
    })
    await t.test('independent real local bindings cannot pick synthetic or multiple-claim Project owners', async () => {
      batch = (await fixture.query('SELECT security.offline_begin_activation($1,$1) AS id', [bytesDigest])).rows[0]?.id
      assert.match(batch, /^[0-9a-f-]{36}$/)
      for (const tag of ['A', 'B', 'inverse', 'multiple1', 'multiple2']) {
        assert.equal((await fixture.query('SELECT security.offline_bind_team($1,$2,$3,$4,NULL,NULL,$5) AS ok',
          [batch, seed.organizationId, seed.teams[tag], 'explicit_local_installation', hash(`original local:${tag}`)]))
          .rows[0]?.ok, true)
      }
      await assert.rejects(fixture.query('SELECT security.offline_bind_team($1,$2,$3,$4,NULL,NULL,$5)',
        [batch, seed.organizationId, seed.teams.synthetic, 'explicit_local_installation', hash('synthetic')]), { code: '23514' })
    })
    await t.test('the one original JS codec verifies full interleaved v1, Unicode and numeric boundaries after actual source locks', async () => {
      const originalHash = (await fixture.query('SELECT entry_hash FROM audit_logs WHERE id=$1', [seed.auditIds[0]]))
        .rows[0]?.entry_hash
      await fixture.query('UPDATE audit_logs SET entry_hash=$2 WHERE id=$1', [seed.auditIds[0], 'f'.repeat(64)])
      await assert.rejects(sealOriginalAuditCheckpoint(fixture, batch, seed.organizationId),
        /original v1 audit chain is broken/)
      await fixture.query('UPDATE audit_logs SET entry_hash=$2 WHERE id=$1', [seed.auditIds[0], originalHash])
      const pid = (await fixture.query('SELECT pg_backend_pid() AS pid')).rows[0]?.pid
      await held.query('BEGIN')
      await held.query('SELECT id FROM audit_logs WHERE id=$1 FOR UPDATE', [seed.auditIds[0]])
      const pending = sealOriginalAuditCheckpoint(fixture, batch, seed.organizationId).then(() => ({ code: null }),
        (error: { code?: string }) => ({ code: error.code }))
      let witnessed = false
      for (let attempt = 0; attempt < 200; attempt += 1) {
        witnessed = (await held.query('SELECT wait_event_type=$2 AS waiting FROM pg_stat_activity WHERE pid=$1',
          [pid, 'Lock'])).rows[0]?.waiting === true
        if (witnessed) break
        await new Promise<void>((resolve) => setTimeout(resolve, 10))
      }
      assert.ok(witnessed, 'The original audit lock wait must actually be observed.')
      await held.query('UPDATE audit_logs SET reason=$2 WHERE id=$1', [seed.auditIds[0], 'Changed original held fixture'])
      await held.query('COMMIT')
      assert.equal((await pending).code, '40001')
      await fixture.query('UPDATE audit_logs SET reason=NULL WHERE id=$1', [seed.auditIds[0]])
      assert.match(await sealOriginalAuditCheckpoint(fixture, batch, seed.organizationId), /^[0-9a-f]{64}$/)
      const checkpoint = await fixture.query('SELECT verified_count FROM security.audit_v1_checkpoints WHERE organization_id=$1',
        [seed.organizationId])
      assert.equal(checkpoint.rows[0]?.verified_count, '5')
    })
    assert.ok((await fixture.query('SELECT 1 FROM security.audit_v1_checkpoints WHERE organization_id=$1',
      [seed.organizationId])).rowCount, 'The independently verified original checkpoint must exist.')
    await t.test('snapshot reports contain only opaque metadata, and contradictory private homes quarantine their descendants', async () => {
      await assertOriginalEmptyTaskSource(fixture, batch, registry, seed)
      const snapshot = await readHistoricalSnapshot(fixture, batch, registry)
      const serialized = JSON.stringify(snapshot)
      assert.ok(!serialized.includes('Original message bytes') && !serialized.includes('historical-upgrade.invalid'))
      preview = await stageHistoricalPreview(fixture, batch, snapshot)
      const byKey = new Map(preview.decisions.map((decision) => [decision.key, decision]))
      for (const tag of ['A', 'B', 'inverse', 'private']) {
        const decision = byKey.get(opaque('messages', seed.messages[tag]!))
        assert.equal(decision?.disposition, 'eligible', tag)
        assert.equal(decision.owner?.teamId, seed.teams[tag === 'private' ? 'A' : tag])
        assert.equal(decision.privateUserId, tag === 'private' ? seed.userId : null)
      }
      for (const tag of ['mixed', 'multiple', 'org_only', 'synthetic', 'cache', 'broken_private', 'personal_assistant']) {
        assert.equal(byKey.get(opaque('messages', seed.messages[tag]!))?.disposition, 'quarantine', tag)
      }
      assert.equal(byKey.get(opaque('knowledge_page_versions', seed.versions.rooted!))?.disposition, 'eligible')
      assert.equal(byKey.get(opaque('knowledge_page_versions', seed.versions.rootless!))?.disposition, 'quarantine')
      for (const index of [0, 1, 2, 4]) assert.equal(byKey.get(opaque('audit_logs', seed.auditIds[index]!))?.disposition,
        'eligible', `complete original audit ${index}`)
      for (const index of [3, 5]) assert.equal(byKey.get(opaque('audit_logs', seed.auditIds[index]!))?.disposition, 'quarantine')
      for (const tag of ['default', 'private']) {
        const decision = byKey.get(opaque('tasks', seed.tasks[tag]!))
        assert.equal(decision?.disposition, 'eligible', tag)
        assert.equal(decision.owner?.teamId, seed.teams.A)
        assert.equal(decision.privateUserId, tag === 'private' ? seed.userId : null)
      }
      for (const tag of ['nonempty', 'scalar', 'array', 'broken_parent', 'wrong_team']) {
        assert.equal(byKey.get(opaque('tasks', seed.tasks[tag]!))?.disposition, 'quarantine', tag)
      }
    })
    assert.ok(preview!, 'The original seeded preview must have been staged before applying it.')
    await t.test('the protected operator previews the same exact owned lineage using all five real restricted identities', async () => {
      const manifestFile = resolve(dirname(seedFile), `activation-${randomUUID()}.json`)
      operatorPreviewFile = resolve(dirname(seedFile), `preview-${randomUUID()}.json`)
      await writeFile(manifestFile, JSON.stringify({ version: 'original-historical-activation-v1',
        registryDigest: registry.digest, backupDigest: bytesDigest, drainDigest: bytesDigest,
        bindings: ['A', 'B', 'inverse', 'multiple1', 'multiple2'].map((tag) => ({
          organizationId: seed.organizationId, teamId: seed.teams[tag], sourceKind: 'explicit_local_installation',
          externalOrganizationId: null, externalTeamId: null, proofDigest: hash(`original local:${tag}`),
        })) }), { mode: 0o600, flag: 'wx' })
      const output = await execute(process.execPath, ['--import', 'tsx', operator, 'preview', manifestFile, operatorPreviewFile])
      assert.match(output.stdout, /Protected preview saved:/)
      const captured = parsePreview(JSON.parse(await readFile(operatorPreviewFile, 'utf8')))
      assert.equal(captured.previewDigest, preview.previewDigest)
      preview = captured; batch = captured.batchId
    })
    await t.test('copied previews cannot authorize archived content or borrow a metadata row permit', async () => {
      const component = preview.components[0]!
      await assert.rejects(fixture.query(`SELECT security.offline_apply_component($1,$2,
        encode(public.digest($3::jsonb::text,'sha256'),'hex'))`, [batch, preview.previewDigest, component]), { code: '42501' })
      await assert.rejects(applyHistoricalPreview(fixture, preview, '0'.repeat(64)), /exact deployment preview/)
      await assert.rejects(fixture.query('SELECT security.offline_stamp_activation_row($1,$2)',
        [batch, opaque('agent_bindings', seed.bindings.private!)]), { code: '42501' })
      await fixture.query('BEGIN')
      assert.equal((await fixture.query('SELECT security.offline_begin_reviewed_application($1,$2) AS ok',
        [batch, preview.previewDigest])).rows[0]?.ok, true)
      await assert.rejects(held.query('SELECT security.offline_stamp_activation_row($1,$2)',
        [batch, opaque('agent_bindings', seed.bindings.private!)]), { code: '42501' })
      await fixture.query('ROLLBACK')
      const taskKey = opaque('tasks', seed.archivedTaskId)
      const taskDecision = preview.decisions.find((row) => row.key === taskKey)
      assert.ok(taskDecision)
      assert.equal(taskDecision.disposition, 'eligible')
      assert.deepEqual(taskDecision.owner, { organizationId: seed.organizationId, teamId: seed.teams.A })
      const unchangedUpdate = 'UPDATE public.tasks SET isolation_state=isolation_state WHERE id=$1'
      await assert.rejects(fixture.query(unchangedUpdate, [seed.archivedTaskId]), { code: 'P0001' })
      await fixture.query('BEGIN')
      try {
        assert.equal((await fixture.query('SELECT security.offline_begin_reviewed_application($1,$2) AS ok',
          [batch, preview.previewDigest])).rows[0]?.ok, true)
        // Prove existing metadata access under its actual NOLOGIN owner, then
        // restore the original offline migrator before product-row operations.
        await fixture.query('SET LOCAL ROLE nessie_data_owner')
        assert.equal((await fixture.query(`SELECT EXISTS(SELECT 1 FROM security.offline_activation_permits
          WHERE batch_id=$1 AND backend_pid=pg_backend_pid() AND transaction_id=txid_current()) AS own`, [batch]))
          .rows[0]?.own, true)
        await fixture.query('RESET ROLE')
        const denied = async (body: () => Promise<unknown>, code = 'P0001') => {
          await fixture.query('SAVEPOINT original_archived_refusal')
          try { await assert.rejects(body, { code }) } finally {
            await fixture.query('ROLLBACK TO SAVEPOINT original_archived_refusal')
          }
        }
        await denied(() => fixture.query(unchangedUpdate, [seed.archivedTaskId]))
        await fixture.query(`UPDATE security.offline_activation_permits SET row_key=$2 WHERE batch_id=$1
          AND backend_pid=pg_backend_pid() AND transaction_id=txid_current()`, [batch, taskKey])
        await assert.rejects(held.query(unchangedUpdate, [seed.archivedTaskId]), { code: 'P0001' })
        // Probe the copied backend before taking the original product statement
        // lock. Then install only real reviewed ancestors in this rollback-only
        // transaction; the direct Task check may never bypass active parents.
        const ancestors = new Set([opaque('projects', seed.projects.A!), opaque('boards', seed.archivedBoardId)])
        const ancestorComponents = preview.components.filter((component) => (JSON.parse(component) as string[])
          .some((key) => ancestors.has(key)))
        assert.equal(ancestorComponents.length, 2)
        for (const component of ancestorComponents) {
          assert.equal((await fixture.query(`SELECT security.offline_apply_component($1,$2,
            encode(public.digest($3::jsonb::text,'sha256'),'hex')) AS ok`, [batch, preview.previewDigest, component]))
            .rows[0]?.ok, true)
        }
        await fixture.query(`UPDATE security.offline_activation_permits SET row_key=$2 WHERE batch_id=$1
          AND backend_pid=pg_backend_pid() AND transaction_id=txid_current()`, [batch, taskKey])
        for (const [sql, values] of [
          ['UPDATE public.tasks SET title=$2 WHERE id=$1', [seed.archivedTaskId, 'Changed archived content']],
          ['UPDATE public.tasks SET board_id=NULL WHERE id=$1', [seed.archivedTaskId]],
          ['UPDATE public.tasks SET owner_user_id=$2 WHERE id=$1', [seed.archivedTaskId, seed.peerId]],
          ['UPDATE public.tasks SET team_id=$2 WHERE id=$1', [seed.archivedTaskId, seed.teams.B]],
          ['UPDATE public.tasks SET organization_id=$2 WHERE id=$1', [seed.archivedTaskId, randomUUID()]],
          ['DELETE FROM public.tasks WHERE id=$1', [seed.archivedTaskId]],
        ] as const) await denied(() => fixture.query(sql, [...values]))
        await denied(() => fixture.query('UPDATE public.tasks SET active_reference_state=$2 WHERE id=$1',
          [seed.archivedTaskId, 'active']), '428C9')
        for (const mutation of [
          `UPDATE security.offline_activation_permits SET backend_pid=pg_backend_pid()+1 WHERE batch_id=$1`,
          `UPDATE security.offline_activation_permits SET transaction_id=txid_current()+1 WHERE batch_id=$1`,
          `UPDATE security.offline_activation_permits SET preview_digest=repeat('0',64) WHERE batch_id=$1`,
          `UPDATE security.offline_activation_permits SET row_key=NULL WHERE batch_id=$1`,
          `UPDATE security.offline_activation_rows SET snapshot=jsonb_set(snapshot,'{revisionDigest}',
            to_jsonb(repeat('0',64))) WHERE batch_id=$1 AND row_key=$2`,
          `UPDATE security.offline_activation_rows SET applied_at=clock_timestamp() WHERE batch_id=$1 AND row_key=$2`,
        ]) await denied(async () => {
          const values = mutation.includes('row_key=$2') ? [batch, taskKey] : [batch]
          await fixture.query(mutation, values)
          return fixture.query(unchangedUpdate, [seed.archivedTaskId])
        })
        const before = (await fixture.query('SELECT to_jsonb(t) AS row FROM public.tasks t WHERE id=$1',
          [seed.archivedTaskId])).rows[0]?.row as Record<string, unknown>
        const stamped = (await fixture.query(`UPDATE public.tasks SET team_id=$2,isolation_state='active'
          WHERE id=$1 RETURNING to_jsonb(tasks) AS row`, [seed.archivedTaskId, seed.teams.A]))
          .rows[0]?.row as Record<string, unknown>
        const preserved = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row)
          .filter(([key]) => !['team_id', 'isolation_state', 'active_reference_state'].includes(key)))
        assert.deepEqual(preserved(stamped), preserved(before))
        assert.equal(before.team_id, null); assert.equal(stamped.team_id, seed.teams.A)
        assert.equal(stamped.isolation_state, 'active'); assert.equal(stamped.active_reference_state, 'active')
        const sealedId = seed.tasks.nonempty!, sealedKey = opaque('tasks', sealedId)
        assert.equal(preview.decisions.find((row) => row.key === sealedKey)?.disposition, 'quarantine')
        await fixture.query(`UPDATE security.offline_activation_permits SET row_key=$2 WHERE batch_id=$1
          AND backend_pid=pg_backend_pid() AND transaction_id=txid_current()`, [batch, sealedKey])
        await denied(() => fixture.query(`UPDATE public.tasks SET team_id=$2,isolation_state='active' WHERE id=$1`,
          [sealedId, seed.teams.A]))
        assert.equal((await fixture.query(`UPDATE public.tasks SET isolation_state='sealed'
          WHERE id=$1 RETURNING team_id,field_values`, [sealedId])).rows[0]?.team_id, null)
      } finally { await fixture.query('ROLLBACK') }
    })
    await t.test('an observed actual source-row lock wait rechecks original revisions and rolls back the full assignment', async () => {
      const original = (await fixture.query('SELECT content FROM messages WHERE id=$1', [seed.messages.A])).rows[0]?.content
      const pid = (await fixture.query('SELECT pg_backend_pid() AS pid')).rows[0]?.pid
      await held.query('BEGIN'); await held.query('SELECT id FROM messages WHERE id=$1 FOR UPDATE', [seed.messages.A])
      let finished = false, sourceError: unknown, heldOpen = true, changed = false, witnessed = false
      const pending = applyHistoricalPreview(fixture, preview, preview.previewDigest).then(() => {
        finished = true; return { code: null }
      }, (error: { code?: string }) => {
        finished = true; sourceError = error; return { code: error.code }
      })
      try {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          if (finished) {
            if (sourceError) throw historicalNativeError(sourceError)
            assert.fail('The original assignment completed without waiting on its retained source.')
          }
          witnessed = (await held.query('SELECT wait_event_type=$2 AS waiting FROM pg_stat_activity WHERE pid=$1',
            [pid, 'Lock'])).rows[0]?.waiting === true
          if (witnessed) break
          await new Promise<void>((resolve) => setTimeout(resolve, 10))
        }
        assert.ok(witnessed, 'The original source lock wait must actually be observed.')
        await held.query('UPDATE messages SET content=$2 WHERE id=$1', [seed.messages.A, 'Changed held original fixture body'])
        changed = true
        await held.query('COMMIT'); heldOpen = false
        assert.equal((await pending).code, '40001')
      } finally {
        if (heldOpen) await held.query('ROLLBACK')
        // Do not overlap another query with a still-running failed application.
        await pending
        if (changed && !heldOpen) await fixture.query('UPDATE messages SET content=$2 WHERE id=$1',
          [seed.messages.A, original])
        if (!witnessed && sourceError) throw historicalNativeError(sourceError)
      }
      assert.equal((await fixture.query(`SELECT state FROM security.offline_activation_batches WHERE id=$1`, [batch]))
        .rows[0]?.state, 'preview')
      assert.equal((await fixture.query('SELECT count(*)::int AS n FROM security.offline_activation_rows WHERE batch_id=$1 AND applied_at IS NOT NULL',
        [batch])).rows[0]?.n, 0)
    })
    await t.test('proved rooted cycles and private homes activate atomically, unchanged and idempotently', async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await applyHistoricalPreview(fixture, preview, preview.previewDigest).catch((error: unknown) => {
          throw historicalNativeError(error)
        })
      }
      assert.equal((await fixture.query('SELECT state FROM security.offline_activation_batches WHERE id=$1', [batch]))
        .rows[0]?.state, 'applied')
      assert.equal((await fixture.query('SELECT count(*)::int AS n FROM security.offline_activation_permits WHERE batch_id=$1', [batch]))
        .rows[0]?.n, 0)
      for (const [locator, originalExpected] of Object.entries(seed.preserved)) {
        const personalTodo = locator === `agents:${seed.agents.personal_assistant}`
        const expected = personalTodo ? seed.personalTodoProducer.expectedDigest : originalExpected
        if (personalTodo) {
          assert.equal((await fixture.query('SELECT checksum FROM _prisma_migrations WHERE migration_name=$1',
            [seed.personalTodoProducer.name])).rows[0]?.checksum, seed.personalTodoProducer.checksum)
          assert.notEqual(expected, originalExpected, 'The exact main producer configuration change is explicit.')
        }
        const [table, id] = locator.split(':')
        const columns = registry.preservedColumns.get(table!)
        assert.ok(columns && /^[a-z][a-z0-9_]*$/.test(table!))
        assert.equal((await fixture.query(`SELECT encode(public.digest((SELECT jsonb_object_agg(k,to_jsonb(t)->k)
          FROM unnest($2::text[]) k)::text,'sha256'),'hex') AS digest FROM public."${table}" t WHERE id=$1`,
        [id, columns])).rows[0]?.digest, expected, locator)
      }
    })
    await t.test('sealed children retain original references while every active FK still requires its exact active same-Team parent', async () => {
      const closed = await fixture.query(`SELECT c.team_id,c.project_id,c.isolation_state,c.active_reference_state,
        p.isolation_state AS parent_state FROM channels c JOIN projects p ON p.id=c.project_id WHERE c.id=$1`,
      [seed.channels.broken_private])
      assert.deepEqual(closed.rows[0], { team_id: seed.teams.A, project_id: seed.projects.A,
        isolation_state: 'sealed', active_reference_state: null, parent_state: 'active' })
      const refused = async (statement: string, parameters: string[]) => {
        await fixture.query('BEGIN')
        try {
          await fixture.query(statement, parameters)
          await assert.rejects(fixture.query('SET CONSTRAINTS ALL IMMEDIATE'), { code: '23503' })
        } finally { await fixture.query('ROLLBACK') }
      }
      await refused('UPDATE channels SET project_id=$2 WHERE id=$1', [seed.channels.A!, seed.projects.B!])
      await refused("UPDATE projects SET isolation_state='sealed' WHERE id=$1", [seed.projects.A!])
      await assert.rejects(fixture.query("UPDATE channels SET active_reference_state='active' WHERE id=$1",
        [seed.channels.broken_private]), { code: '428C9' })
      const physical = JSON.parse(await readFile(new URL('../scripts/lineage/snapshot-foreign-keys.json', import.meta.url),
        'utf8')) as { constraints: Array<{ table: string; name: string }> }
      const actual = await fixture.query(`SELECT count(*)::int AS n FROM pg_constraint c JOIN pg_attribute a
        ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) AND a.attname='active_reference_state'
        WHERE c.conname=ANY($1::text[]) AND c.contype='f' AND c.condeferrable AND c.condeferred`,
      [physical.constraints.map((row) => row.name)])
      assert.equal(actual.rows[0]?.n, physical.constraints.length)
      const agents = [randomUUID(), randomUUID()]
      for (const [index, tag] of ['A', 'B'].entries()) await fixture.query(`INSERT INTO agents
        (id,organization_id,team_id,project_id,name,isolation_state,updated_at) VALUES($1,$2,$3,$4,$5,'active',now())`,
      [agents[index], seed.organizationId, seed.teams[tag!], seed.projects[tag!], 'Owned nullable FK witness'])
      await refused('UPDATE threads SET agent_id=$2 WHERE id=$1', [seed.threads.A!, agents[1]!])
      const before = (await fixture.query('SELECT organization_id,team_id,isolation_state FROM threads WHERE id=$1',
        [seed.threads.A])).rows[0]
      await fixture.query('BEGIN')
      try {
        await fixture.query('UPDATE threads SET agent_id=$2 WHERE id=$1', [seed.threads.A, agents[0]])
        await fixture.query('DELETE FROM agents WHERE id=$1', [agents[0]])
        await fixture.query('SET CONSTRAINTS ALL IMMEDIATE')
        const after = (await fixture.query('SELECT organization_id,team_id,isolation_state,agent_id FROM threads WHERE id=$1',
          [seed.threads.A])).rows[0]
        assert.deepEqual(after, { ...before, agent_id: null })
        await fixture.query('COMMIT')
      } catch (error) { await fixture.query('ROLLBACK'); throw error }
      await fixture.query('DELETE FROM agents WHERE id=$1', [agents[1]])

    })
    await t.test('the exact reviewed protected CLI applies idempotently and refuses a substituted digest', async () => {
      const output = await execute(process.execPath, ['--import', 'tsx', operator, 'apply',
        operatorPreviewFile, preview.previewDigest])
      assert.match(output.stdout, /Exact reviewed original history applied/)
      await assert.rejects(execute(process.execPath, ['--import', 'tsx', operator, 'apply', operatorPreviewFile, '0'.repeat(64)]))
    })
    const sessions: string[] = []
    for (const [userId, teamId] of [[seed.userId, seed.teams.A], [seed.peerId, seed.teams.A],
      [seed.userId, seed.teams.B],
      [seed.userId, seed.teams.inverse]]) {
      const sid = randomUUID(); sessions.push(sid)
      await fixture.query(`INSERT INTO auth_sessions(id,user_id,selected_organization_id,selected_team_id,created_at)
        VALUES($1,$2,$3,$4,now())`, [sid, userId, seed.organizationId, teamId])
      await fixture.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local-fixture',$5,now()+interval '1 hour')`, [sid, userId, seed.organizationId, teamId, hash(sid)])
    }
    const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
      assert.ok(typeof proof === 'number' && proof >= 0 && proof <= 3)
      const teamId = proof === 2 ? seed.teams.B! : proof === 3 ? seed.teams.inverse! : seed.teams.A!
      return { organizationId: seed.organizationId, teamId,
        principalKind: 'user', principalId: proof === 1 ? seed.peerId : seed.userId, subjectVersion: '0',
        authorityKind: 'human_session', authorityRef: sessions[proof]!, authorityFence: '0',
        externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
    } })
    const scoped = async <T>(proof: number, action: () => Promise<T>): Promise<T> =>
      withAdmittedTeamScope(await admitter.admit(proof), action)
    await t.test('real restricted raw SQL and Prisma retain original owner history while refusing guessed sibling or peer rows', async () => {
      for (const proof of [0, 1, 2, 3]) await scoped(proof, async () => {
        for (const tag of Object.keys(seed.messages)) {
          const teamMatch = (proof === 2 && tag === 'B') || (proof === 3 && tag === 'inverse')
            || ((proof === 0 || proof === 1) && tag === 'A')
          const privateMatch = proof === 0 && tag === 'private'
          const result = await native.query('SELECT id,content FROM messages WHERE id=$1', [seed.messages[tag]])
          assert.equal(result.rowCount, teamMatch || privateMatch ? 1 : 0, `${proof}:${tag}`)
          if (!teamMatch && !privateMatch) assert.equal((await native.query('DELETE FROM messages WHERE id=$1',
            [seed.messages[tag]])).rowCount, 0)
        }
        for (const [tag, id] of Object.entries(seed.tasks)) {
          const allowed = tag === 'default' && (proof === 0 || proof === 1) || tag === 'private' && proof === 0
          assert.equal((await native.query('SELECT id,field_values FROM tasks WHERE id=$1', [id])).rowCount,
            allowed ? 1 : 0, `original Task ${proof}:${tag}`)
        }
        const db = getPrismaClient({ connectionLimit: 1 })
        if (proof === 0) assert.deepEqual((await db.task.findUniqueOrThrow({
          where: { id: seed.tasks.private! },
        })).fieldValues, {})
        else assert.equal(await db.task.findUnique({ where: { id: seed.tasks.private! } }), null)
        if (proof === 0) assert.equal((await db.knowledgePageVersion.findUniqueOrThrow({
          where: { id: seed.versions.rooted! } })).body, 'Original document bytes rooted: 日本語')
        if (proof !== 0 && proof !== 1) assert.equal(await db.knowledgePageVersion.findUnique({
          where: { id: seed.versions.rooted! } }), null)
      })
    })
    await t.test('per-Team v2 starts independently from checkpoint-bound genesis, without filtered v1 adjacency', async () => {
      for (const proof of [0, 2, 3]) await scoped(proof, async () => {
        const db = getPrismaClient({ connectionLimit: 1 })
        await writeAuditEntry(db, { organizationId: seed.organizationId, actorType: 'user', actorId: seed.userId,
          action: 'historical_cutover_fixture', resourceType: 'fixture', outcome: 'success', requestId: randomUUID() })
        const result = await verifyAuditChain(db, seed.organizationId)
        assert.equal(result.valid, true); assert.equal(result.complete, true); assert.equal(result.chainVersion, 2)
        assert.equal(result.checkedCount, 1); assert.equal(result.legacyIndividualHashes?.valid, true)
        assert.equal(result.legacyIndividualHashes?.checkedCount, proof === 0 ? 2 : 1)
      })
      const anchors = await fixture.query(`SELECT anchor_digest FROM security.audit_v2_anchors
        WHERE organization_id=$1 AND team_id=ANY($2::uuid[])`, [seed.organizationId, Object.values(seed.teams)])
      assert.equal(new Set(anchors.rows.map((row) => row.anchor_digest)).size, 5)
    })
  } finally {
    await held.query('ROLLBACK'); await held.end(); await fixture.end(); await native.end(); await disconnectPrismaClient()
  }
})
