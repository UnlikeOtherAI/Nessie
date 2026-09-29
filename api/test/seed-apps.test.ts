import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { DEEPCRM_CATALOG_ID } from '../src/db/seed-connectors.js'
import { seedAppStoreListings } from '../src/db/seed-apps.js'

type UpdateArgs = { where: { id: string }; data: Record<string, unknown> }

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
