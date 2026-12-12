import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

if (!process.env.DATABASE_URL) throw new Error('SECRET_SUBJECT_MIGRATION_REQUIRES_ISOLATED_DATABASE')

test('subject migration backfills exact bound UUID anchors, preserves namespaces and fails closed on unresolved identities', async () => {
  const prisma = new PrismaClient()
  try {
    await prisma.$transaction(async tx => {
      // Transaction-local tables exercise the actual upgrade SQL against legacy
      // rows without mutating another suite's data or a real secret namespace.
      await tx.$executeRawUnsafe('CREATE TEMP TABLE organizations (id uuid PRIMARY KEY, external_org_id text) ON COMMIT DROP')
      await tx.$executeRawUnsafe('CREATE TEMP TABLE users (id uuid PRIMARY KEY, uoa_sub text) ON COMMIT DROP')
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE secrets (id uuid PRIMARY KEY, organization_id uuid,
        scope_type text, scope_id uuid, reference text, vault_reference text) ON COMMIT DROP`)
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE secret_grants (id uuid PRIMARY KEY, secret_id uuid,
        principal_type text, principal_id uuid) ON COMMIT DROP`)
      const bound = randomUUID()
      const local = randomUUID()
      const user = randomUUID()
      const unresolved = randomUUID()
      const noSubject = randomUUID()
      const paddedUser = randomUUID()
      await tx.$executeRaw`INSERT INTO organizations VALUES (${bound}::uuid, 'uoa:bound'), (${local}::uuid, NULL)`
      await tx.$executeRaw`INSERT INTO users VALUES (${user}::uuid, 'subject:opaque/exact'), (${noSubject}::uuid, '   ')`
      await tx.$executeRaw`INSERT INTO users VALUES (${paddedUser}::uuid, ' subject:verbatim ')`
      const personal = randomUUID()
      const unbound = randomUUID()
      const missing = randomUUID()
      const whitespace = randomUUID()
      const team = randomUUID()
      const padded = randomUUID()
      for (const [id, org, scope, anchor] of [[personal, bound, 'personal', user], [unbound, local, 'personal', user],
        [missing, bound, 'personal', unresolved], [whitespace, bound, 'personal', noSubject],
        [team, bound, 'team', user], [padded, bound, 'personal', paddedUser]]) {
        await tx.$executeRaw`INSERT INTO secrets VALUES (${id}::uuid, ${org}::uuid, ${scope}, ${anchor}::uuid,
          ${`sec_${id}`}, ${`unchanged-vault:${id}`})`
      }
      const userGrant = randomUUID()
      const agentGrant = randomUUID()
      const localGrant = randomUUID()
      const missingGrant = randomUUID()
      for (const [id, secret, kind, anchor] of [[userGrant, personal, 'user', user], [agentGrant, personal, 'agent', user],
        [localGrant, unbound, 'user', user], [missingGrant, personal, 'user', unresolved]]) {
        await tx.$executeRaw`INSERT INTO secret_grants VALUES (${id}::uuid, ${secret}::uuid, ${kind}, ${anchor}::uuid)`
      }
      const sql = await readFile(new URL('../prisma/historical-test-fixtures/20261107231500_secret_uoa_subject_authority/migration.sql',
        import.meta.url), 'utf8')
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) {
        await tx.$executeRawUnsafe(statement)
      }
      const secrets = await tx.$queryRaw<Array<{ id: string; scope_id: string; reference: string;
        vault_reference: string; owner_uoa_subject: string | null }>>`SELECT * FROM secrets`
      assert.equal(secrets.find(row => row.id === personal)?.owner_uoa_subject, 'subject:opaque/exact')
      assert.equal(secrets.find(row => row.id === padded)?.owner_uoa_subject, ' subject:verbatim ')
      for (const id of [unbound, missing, whitespace, team]) {
        assert.equal(secrets.find(row => row.id === id)?.owner_uoa_subject, null)
      }
      for (const row of secrets) {
        assert.equal(row.reference, `sec_${row.id}`)
        assert.equal(row.vault_reference, `unchanged-vault:${row.id}`)
      }
      assert.equal(secrets.find(row => row.id === personal)?.scope_id, user)
      const grants = await tx.$queryRaw<Array<{ id: string; principal_id: string;
        principal_uoa_subject: string | null }>>`SELECT * FROM secret_grants`
      assert.equal(grants.find(row => row.id === userGrant)?.principal_uoa_subject, 'subject:opaque/exact')
      for (const id of [agentGrant, localGrant, missingGrant]) {
        assert.equal(grants.find(row => row.id === id)?.principal_uoa_subject, null)
      }
      assert.equal(grants.find(row => row.id === userGrant)?.principal_id, user)
      await tx.$executeRawUnsafe('SAVEPOINT invalid_subject')
      await assert.rejects(tx.$executeRaw`UPDATE secrets SET owner_uoa_subject = 'forbidden' WHERE id = ${team}::uuid`,
        /secret_owner_uoa_subject_scope/)
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT invalid_subject')
      await assert.rejects(tx.$executeRaw`UPDATE secret_grants SET principal_uoa_subject = 'forbidden'
        WHERE id = ${agentGrant}::uuid`, /secret_grant_uoa_subject_principal/)
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT invalid_subject')
    }, { timeout: 30_000 })
  } finally { await prisma.$disconnect() }
})
