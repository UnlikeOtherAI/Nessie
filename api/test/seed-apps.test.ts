import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { DEEPCRM_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID, ODOO_CATALOG_ID, XERO_CATALOG_ID } from '../src/db/seed-connectors.js'
import { seedAppStoreListings } from '../src/db/seed-apps.js'

type UpdateArgs = { where: { id: string }; data: Record<string, unknown> }

test('Odoo and Google Analytics use the existing Nessie trust and App Store surfaces', async () => {
  const updates: UpdateArgs[] = []
  const prisma = { mcpCatalogEntry: {
    findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, slug: null }),
    findFirst: async () => null,
    update: async (args: UpdateArgs) => { updates.push(args); return args.data },
  } } as unknown as PrismaClient
  await seedAppStoreListings(prisma)
  for (const [id, slug, category] of [[ODOO_CATALOG_ID, 'odoo', 'crm_sales'],
    [GOOGLE_ANALYTICS_CATALOG_ID, 'google-analytics', 'analytics']]) {
    const entry = updates.find(row => row.where.id === id)
    assert.ok(entry)
    assert.equal(entry.data.slug, slug)
    assert.equal(entry.data.primaryCategory, category)
    assert.equal(entry.data.trustLevel, 'nessie')
    assert.equal(entry.data.moderationState, 'approved')
    assert.equal(entry.data.distribution, 'remote')
  }
})

test('DeepCRM sits on the CRM & Sales shelf as a first-party app', async () => {
  const updates: UpdateArgs[] = []
  const prisma = {
    mcpCatalogEntry: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, slug: null }),
      findFirst: async () => null,
      update: async (args: UpdateArgs) => {
        updates.push(args)
        return args.data
      },
    },
  } as unknown as PrismaClient

  const result = await seedAppStoreListings(prisma)
  assert.deepEqual(result.missing, [])

  const deepCrm = updates.find((update) => update.where.id === DEEPCRM_CATALOG_ID)
  assert.ok(deepCrm)
  assert.equal(deepCrm.data.slug, 'deep-crm')
  assert.equal(deepCrm.data.displayName, 'DeepCRM')
  assert.equal(deepCrm.data.primaryCategory, 'crm_sales')
  assert.deepEqual(deepCrm.data.categories, ['crm_sales'])
  assert.equal(deepCrm.data.trustLevel, 'nessie')
  // Switched on by a team's CRM choice, not installed from a shelf.
  assert.equal(deepCrm.data.featured, false)
})

test('Xero sits on the Finance shelf as a first-party app a person connects', async () => {
  const updates: UpdateArgs[] = []
  const prisma = {
    mcpCatalogEntry: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, slug: null }),
      findFirst: async () => null,
      update: async (args: UpdateArgs) => {
        updates.push(args)
        return args.data
      },
    },
  } as unknown as PrismaClient

  await seedAppStoreListings(prisma)
  const xero = updates.find((update) => update.where.id === XERO_CATALOG_ID)
  assert.ok(xero)
  assert.equal(xero.data.slug, 'xero')
  // The connection card names the provider by this, in its own sentences.
  assert.equal(xero.data.displayName, 'Xero')
  assert.equal(xero.data.primaryCategory, 'finance')
  assert.deepEqual(xero.data.categories, ['finance'])
  assert.equal(xero.data.trustLevel, 'nessie')
  assert.equal(xero.data.moderationState, 'approved')
  // A connect-an-account app: `builtin` would draw it "always available" with no Connect.
  assert.equal(xero.data.distribution, 'remote')
  assert.equal(xero.data.featured, false)
})
