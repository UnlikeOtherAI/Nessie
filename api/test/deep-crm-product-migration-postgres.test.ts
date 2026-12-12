import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { PrismaClient } from '@prisma/client'
import { getIntegrationPluginManifest, isManagedIntegrationCatalogEntry } from '@nessie/mcp-manage'

import { DEEPCRM_CATALOG_ID } from '../src/db/seed-connectors.js'
import { syncUoaProductAccountLinks } from '../src/sections/integrations/services/integrations.js'

/**
 * `20260929100000_deep_crm_product` against a database that already applied
 * it (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md,
 * case 21): running it again changes nothing, the product and its catalog
 * entry form a managed pair, and a UOA login — which links every first-party
 * `uoa_sso` product — tolerates the new row.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const migrationsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../prisma/migrations')
const migrationSql = readFileSync(resolve(migrationsDir, '20260929100000_deep_crm_product/migration.sql'), 'utf8')
const categorySql = readFileSync(
  resolve(migrationsDir, '20260929095000_integrated_product_category_crm_sales/migration.sql'),
  'utf8',
)

/**
 * The migration's statements, one at a time: a prepared statement holds one
 * command. Statements end at a line-final semicolon; the one inside the setup
 * hint's text is mid-line.
 */
const migrationStatements = migrationSql
  .split(/;[ \t]*\r?\n/)
  .map((statement) => statement.split(/\r?\n/).filter((line) => !line.trim().startsWith('--')).join('\n').trim())
  .filter((statement) => statement.length > 0)

const runMigration = async (prisma: PrismaClient): Promise<void> => {
  for (const statement of migrationStatements) await prisma.$executeRawUnsafe(statement)
}

/** The public entry `seedPublicConnectors` writes; present on every seeded install. */
const ensureCatalogEntry = (prisma: PrismaClient) => prisma.$executeRawUnsafe(`
  INSERT INTO mcp_catalog_entries (id, organization_id, name, label, description, protocol, auth_method,
    auth_config, default_transport_config, vendor, status, visibility, created_by, created_at, updated_at)
  VALUES ($1::uuid, NULL, 'deep-crm', 'DeepCRM', 'DeepCRM', 'http', 'bearer', '{"method":"bearer"}'::jsonb,
    '{"transport":"http","url":"https://api.deepcrm.live/mcp"}'::jsonb, 'UnlikeOtherAI', 'published', 'public',
    '00000000-0000-0000-0000-000000000000'::uuid, now(), now())
  ON CONFLICT (id) DO NOTHING`, DEEPCRM_CATALOG_ID)

runDatabaseTest('the deep-crm product migration is idempotent and pairs the product with its catalog entry', async () => {
  const prisma = new PrismaClient()
  try {
    assert.equal(migrationStatements.length, 2, 'the product upsert and the catalog link')
    // The category migration is idempotent too, and runs on its own.
    await prisma.$executeRawUnsafe(categorySql)
    await ensureCatalogEntry(prisma)
    await runMigration(prisma)
    const first = await prisma.integratedProduct.findUniqueOrThrow({ where: { slug: 'deep-crm' } })
    await runMigration(prisma)
    const again = await prisma.integratedProduct.findUniqueOrThrow({ where: { slug: 'deep-crm' } })

    assert.equal(await prisma.integratedProduct.count({ where: { slug: 'deep-crm' } }), 1)
    assert.equal(again.id, first.id)
    assert.equal(again.name, 'DeepCRM')
    assert.equal(again.category, 'crm_sales', 'a CRM, not project management')
    assert.equal(again.authMode, 'uoa_sso')
    assert.equal(again.pluginManifestRef, 'first-party/deep-crm')
    assert.equal(again.launchUrl, null)
    assert.equal(again.apiBaseUrl, 'https://api.deepcrm.live')
    assert.equal(again.mcpCatalogEntryId, DEEPCRM_CATALOG_ID)
    assert.equal(getIntegrationPluginManifest('deep-crm')?.manifestRef, again.pluginManifestRef)
    // The pair every generic lifecycle mutation now refuses.
    assert.equal(await isManagedIntegrationCatalogEntry(prisma, DEEPCRM_CATALOG_ID), true)
  } finally {
    await prisma.$disconnect()
  }
})

runDatabaseTest('a UOA login links the deep-crm product without complaint', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `deep-crm-login-${suffix}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Ondrej', email: `deep-crm-login-${suffix}@example.test` },
  })
  try {
    await runMigration(prisma)
    await syncUoaProductAccountLinks(prisma, {
      email: user.email,
      externalSubject: `uoa|${suffix}`,
      organizationId: organization.id,
      team: undefined,
      uoaTokenVersion: 3,
      userId: user.id,
    })
    const link = await prisma.productAccountLink.findFirst({
      where: { organizationId: organization.id, userId: user.id, productSlug: 'deep-crm' },
    })
    assert.equal(link?.status, 'linked')
    assert.equal(link?.uoaSub, `uoa|${suffix}`)
    // A second login moves nothing it should not.
    await syncUoaProductAccountLinks(prisma, {
      email: user.email,
      externalSubject: `uoa|${suffix}`,
      organizationId: organization.id,
      team: undefined,
      uoaTokenVersion: 4,
      userId: user.id,
    })
    assert.equal(await prisma.productAccountLink.count({
      where: { organizationId: organization.id, userId: user.id, productSlug: 'deep-crm' },
    }), 1)
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
