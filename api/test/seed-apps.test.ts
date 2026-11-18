import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { API_APP_DEFINITIONS } from '@nessie/api-apps'

import { DEEPCRM_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID, ODOO_CATALOG_ID, XERO_CATALOG_ID } from '../src/db/seed-connectors.js'
import { seedAppStoreListings } from '../src/db/seed-apps.js'
import { BUILTIN_APP_LISTINGS, builtinAppCopy } from '../src/db/builtin-apps.js'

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

test('each API app is listed from its definition as a Nessie-made app', async () => {
  const updates: UpdateArgs[] = []
  const prisma = { mcpCatalogEntry: {
    findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, slug: null }),
    findFirst: async () => null,
    update: async (args: UpdateArgs) => { updates.push(args); return args.data },
  } } as unknown as PrismaClient
  assert.deepEqual((await seedAppStoreListings(prisma)).missing, [])
  for (const definition of API_APP_DEFINITIONS) {
    const entry = updates.find(row => row.where.id === definition.catalogId)
    assert.ok(entry, definition.slug)
    assert.equal(entry.data.slug, definition.slug)
    assert.equal(entry.data.displayName, definition.name)
    assert.equal(entry.data.shortDescription, definition.listing.shortDescription)
    assert.equal(entry.data.documentationUrl, definition.documentation)
    assert.deepEqual(entry.data.categories, definition.categories)
    assert.equal(entry.data.trustLevel, 'nessie')
    assert.equal(entry.data.contentOrigin, 'nessie')
    assert.equal(entry.data.distribution, 'remote')
  }
  // Every Nessie listing carries the same authorship; a verified third-party one does not.
  assert.equal(updates.find(row => row.where.id === XERO_CATALOG_ID)?.data.contentOrigin, 'nessie')
  assert.equal(updates.find(row => row.data.slug === 'context7')?.data.contentOrigin, undefined)
})

const listingStub = (taken: ReadonlySet<string> = new Set()) => {
  const updates: UpdateArgs[] = []
  const prisma = {
    mcpCatalogEntry: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, slug: null }),
      findFirst: async ({ where }: { where: { slug?: string } }) =>
        where.slug && taken.has(where.slug) ? { id: 'someone-else' } : null,
      update: async (args: UpdateArgs) => { updates.push(args); return args.data },
    },
  } as unknown as PrismaClient
  return { prisma, updates }
}

test('each built-in app gets its listing from the same typed list, made by Nessie', async () => {
  const { prisma, updates } = listingStub()
  const result = await seedAppStoreListings(prisma)
  assert.deepEqual(result.missing, [])
  for (const app of BUILTIN_APP_LISTINGS) {
    const entry = updates.find((update) => update.where.id === app.id)
    assert.ok(entry, app.slug)
    assert.equal(entry.data.slug, app.slug)
    assert.equal(entry.data.displayName, app.displayName)
    assert.equal(entry.data.shortDescription, builtinAppCopy(app, { slackPostingEnabled: false }).shortDescription)
    assert.deepEqual(entry.data.aliases, app.aliases)
    assert.deepEqual(entry.data.categories, [app.primaryCategory, ...app.secondaryCategories])
    assert.equal(entry.data.distribution, 'builtin')
    assert.equal(entry.data.trustLevel, 'nessie')
    // Its classification, and so the shared trust state, reads "made".
    assert.equal(entry.data.contentOrigin, 'nessie')
    assert.equal(entry.data.moderationState, 'approved')
  }
  // A listing Nessie does not mark as its own keeps its own origin.
  for (const update of updates) {
    if (update.data.trustLevel !== 'nessie') assert.equal(update.data.contentOrigin, undefined)
  }
})

test('the Slack listing says posting is not available yet until the operator enables it', async () => {
  const slack = BUILTIN_APP_LISTINGS.find((app) => app.slug === 'slack')
  assert.ok(slack?.untilEnabled)
  assert.equal(slack.untilEnabled.setting, 'slackPostingEnabled')
  for (const slackPostingEnabled of [false, true]) {
    const { prisma, updates } = listingStub()
    await seedAppStoreListings(prisma, { slackPostingEnabled })
    const written = updates.find((update) => update.where.id === slack.id)?.data
    const copy = slackPostingEnabled ? slack : slack.untilEnabled
    assert.equal(written?.shortDescription, copy.shortDescription, `posting ${slackPostingEnabled}`)
    assert.equal(written?.longDescription, copy.longDescription, `posting ${slackPostingEnabled}`)
  }
})

test('a built-in app never takes a slug another app already holds', async () => {
  const { prisma, updates } = listingStub(new Set(['gmail']))
  await seedAppStoreListings(prisma)
  const gmail = BUILTIN_APP_LISTINGS.find((app) => app.slug === 'gmail')
  assert.ok(gmail)
  assert.equal('slug' in (updates.find((update) => update.where.id === gmail.id)?.data ?? {}), false)
})
