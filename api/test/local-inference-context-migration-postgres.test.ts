import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('local context upgrade accepts bounded owner manifests and retains the observed-model ceiling', async () => {
  const prisma = new PrismaClient()
  const migration = await readFile(new URL(
    '../prisma/historical-test-fixtures/20261009150000_owner_configured_local_context/migration.sql',
    import.meta.url,
  ), 'utf8')
  try {
    await prisma.$transaction(async (tx) => {
      // Explicit pg_temp qualification keeps this test away from shared state.
      await tx.$executeRawUnsafe('CREATE TEMP TABLE agent_local_inference_bindings (num_ctx INTEGER NOT NULL, capability_snapshot JSONB NOT NULL, CONSTRAINT agent_local_inference_bindings_num_ctx_chk CHECK (num_ctx > 0 AND num_ctx <= 8192)) ON COMMIT DROP')
      for (const statement of migration
        .replaceAll('"agent_local_inference_bindings"', 'pg_temp."agent_local_inference_bindings"')
        .split(';').filter((part) => part.trim())) {
        await tx.$executeRawUnsafe(statement)
      }
      const cases = [
        { context: 8192, identity: null, allowed: true },
        { context: 131072, identity: 'owner_configuration', allowed: true },
        { context: 262144, identity: 'owner_configuration', allowed: true },
        { context: 1000000, identity: 'owner_configuration', allowed: true },
        { context: 0, identity: 'owner_configuration', allowed: false },
        { context: -1, identity: 'owner_configuration', allowed: false },
        { context: 8193, identity: null, allowed: false },
        { context: 262144, identity: 'unknown', allowed: false },
        { context: 1000001, identity: 'owner_configuration', allowed: false },
      ]
      for (const item of cases) {
        await tx.$executeRawUnsafe('SAVEPOINT context_case')
        const snapshot = item.identity ? { identitySource: item.identity } : {}
        const insert = () => tx.$executeRawUnsafe('INSERT INTO pg_temp.agent_local_inference_bindings (num_ctx, capability_snapshot) VALUES ($1, $2::jsonb)', item.context, JSON.stringify(snapshot))
        if (item.allowed) {
          assert.equal(await insert(), 1)
        } else {
          await assert.rejects(insert, /agent_local_inference_bindings_num_ctx_chk/)
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT context_case')
        }
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT context_case')
      }
    }, { timeout: 10000 })
  } finally {
    await prisma.$disconnect()
  }
})
