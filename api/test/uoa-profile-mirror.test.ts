import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import pg from 'pg'

const databaseUrl = process.env.DATABASE_URL

test('UOA profile migration removes SSO copies, preserves local profiles, and prevents reintroduction',
  { skip: !databaseUrl }, async () => {
    const client = new pg.Client({ connectionString: databaseUrl })
    await client.connect()
    const schema = `identity_${randomUUID().replaceAll('-', '')}`
    try {
      await client.query('BEGIN')
      await client.query(`CREATE SCHEMA ${schema}`)
      await client.query(`SET LOCAL search_path TO ${schema}`)
      await client.query(`CREATE TABLE users (id text PRIMARY KEY, uoa_sub text,
        email text NOT NULL, display_name text NOT NULL, avatar_url text,
        avatar_attachment_id text, password_hash text)`)
      await client.query(`INSERT INTO users VALUES
        ('sso','subject','old@example.test','Old name','old-avatar','old-attachment','old-password'),
        ('local',NULL,'local@example.test','Local name','local-avatar',NULL,'local-password')`)
      await client.query(readFileSync(new URL('../prisma/migrations/20261022130000_remove_uoa_profile_mirrors/migration.sql', import.meta.url), 'utf8'))
      const result = await client.query('SELECT * FROM users ORDER BY id')
      assert.equal(result.rows[0].email, 'local@example.test')
      assert.equal(result.rows[0].display_name, 'Local name')
      assert.equal(result.rows[0].password_hash, 'local-password')
      assert.deepEqual(result.rows[1], { id: 'sso', uoa_sub: 'subject', email: null,
        display_name: null, avatar_url: null, avatar_attachment_id: null, password_hash: null })
      await assert.rejects(client.query("UPDATE users SET display_name='Mirror' WHERE id='sso'"),
        (error: unknown) => (error as { code?: string }).code === '23514')
    } finally {
      await client.query('ROLLBACK')
      await client.end()
    }
  })
