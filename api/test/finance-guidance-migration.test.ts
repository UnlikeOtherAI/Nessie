import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import pg from 'pg'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('finance migration removes confinement and preserves deliberate policy choices', async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  const schema = `finance_upgrade_${randomUUID().replaceAll('-', '')}`
  try {
    await client.query('BEGIN')
    await client.query(`CREATE SCHEMA "${schema}"`)
    await client.query(`SET LOCAL search_path TO "${schema}"`)
    await client.query(`
      CREATE TABLE agents (id text PRIMARY KEY, system_managed boolean, system_slug text, tool_policy jsonb);
      CREATE TABLE runs (id text);
      CREATE TABLE run_thread_pending_messages (id text);
      CREATE TABLE agent_mailbox_messages (id text);
      CREATE TABLE scoped_settings (key text);
    `)
    await client.query(await readFile(new URL(
      '../prisma/historical-test-fixtures/20261005190000_financial_boundary/migration.sql', import.meta.url), 'utf8'))
    const policy = {
      executor_list: false, workflow_run: true, custom_tool: false, executor_standing_policy_prepare: false,
    }
    for (const [id, managed, slug] of [
      ['cfo', true, 'cfo'], ['custom-cfo', false, 'cfo'], ['other', true, 'cto'],
    ] as const) {
      await client.query('INSERT INTO agents VALUES ($1, $2, $3, $4, $5)',
        [id, managed, slug, JSON.stringify(policy), 'drafts_only'])
    }
    await client.query("INSERT INTO scoped_settings VALUES ('browser.draftsOnlyBlockedSites'), ('ordinary.setting')")
    await client.query(await readFile(new URL(
      '../prisma/historical-test-fixtures/20261006020000_remove_financial_boundary/migration.sql', import.meta.url), 'utf8'))
    const policies = await client.query('SELECT id, tool_policy FROM agents ORDER BY id')
    const actual = Object.fromEntries(policies.rows.map((row) => [row.id, row.tool_policy]))
    assert.deepEqual(actual.cfo, {
      workflow_run: true, custom_tool: false, executor_standing_policy_prepare: false,
    })
    assert.deepEqual(actual['custom-cfo'], policy)
    assert.deepEqual(actual.other, policy)
    assert.deepEqual((await client.query('SELECT key FROM scoped_settings')).rows, [{ key: 'ordinary.setting' }])
    const columns = await client.query(`SELECT table_name FROM information_schema.columns
      WHERE table_schema = $1 AND column_name = 'financial_boundary'`, [schema])
    assert.equal(columns.rowCount, 0)
    assert.equal((await client.query(`SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = $1 AND t.typname = 'FinancialBoundary'`, [schema])).rowCount, 0)
    assert.equal((await client.query(`SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND t.tgname = 'agents_financial_boundary_one_way'`, [schema])).rowCount, 0)
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})
