import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { McpServerAuthConfigSchema, McpTransportConfigSchema } from '@nessie/schemas'
import { MANAGED_PRODUCT_SLUGS } from '@nessie/mcp-manage'
import { McpOAuth2AuthConfigSchema } from '@nessie/schemas'

import { DEEPCRM_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID, ODOO_CATALOG_ID, seedPublicConnectors, XERO_CATALOG_ID } from '../src/db/seed-connectors.js'
import { BUILTIN_APP_LISTINGS } from '../src/db/builtin-apps.js'

type UpsertArgs = {
  where: { id: string }
  update: Record<string, unknown>
  create: Record<string, unknown>
}

const makePrismaStub = (): {
  prisma: PrismaClient
  upserts: UpsertArgs[]
  productLinks: unknown[]
  instanceWrites: unknown[]
} => {
  const upserts: UpsertArgs[] = []
  const productLinks: unknown[] = []
  const instanceWrites: unknown[] = []
  const prisma = {
    $transaction: async (run: (tx: PrismaClient) => Promise<unknown>) => run(prisma as unknown as PrismaClient),
    organizationMember: {
      findFirst: async () => ({
        userId: '00000000-0000-4000-8000-000000000001',
      }),
    },
    mcpCatalogEntry: {
      findUnique: async () => null,
      upsert: async (args: UpsertArgs) => {
        upserts.push(args)
        return args.create
      },
    },
    integratedProduct: {
      updateMany: async (args: unknown) => {
        productLinks.push(args)
        return { count: 1 }
      },
    },
    mcpServerInstance: {
      updateMany: async (args: unknown) => { instanceWrites.push(args) },
    },
  }

  return { prisma: prisma as unknown as PrismaClient, upserts, productLinks, instanceWrites }
}

test('Odoo and Google Analytics seed first-party transports with scoped credentials', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedPublicConnectors(prisma)
  for (const [id, provider] of [[ODOO_CATALOG_ID, 'odoo'], [GOOGLE_ANALYTICS_CATALOG_ID, 'google-analytics']]) {
    const entry = upserts.find(row => row.where.id === id)
    assert.ok(entry)
    for (const write of [entry.create, entry.update]) {
      assert.deepEqual(write.defaultTransportConfig, { transport: 'first_party', provider })
      assert.equal(write.visibility, 'public')
      assert.equal(write.status, 'published')
      assert.equal(write.name, provider)
      if (provider === 'google-analytics') {
        assert.equal(write.authMethod, 'oauth2')
        const auth = McpOAuth2AuthConfigSchema.parse(write.authConfig)
        assert.equal(auth.clientId, undefined)
        assert.equal(auth.clientSecret, undefined)
        assert.equal(auth.clientSource, 'operator_or_instance')
        assert.equal(auth.resourceIndicator, false)
        assert.deepEqual(auth.scopes, ['https://www.googleapis.com/auth/analytics.readonly'])
        assert.equal(auth.tokenUrl, 'https://oauth2.googleapis.com/token')
        assert.equal(new URL(auth.authorizationUrl!).searchParams.get('access_type'), 'offline')
      } else {
        assert.equal(write.authMethod, 'api_key')
        assert.deepEqual(write.authConfig, { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' })
      }
    }
  }
})

test('seedPublicConnectors publishes deep.agent crawl as the web scanning template', async () => {
  const { prisma, upserts } = makePrismaStub()

  const result = await seedPublicConnectors(prisma)

  assert.equal(result.seeded, 6 + BUILTIN_APP_LISTINGS.length)
  const crawl = upserts.find(
    (entry) => entry.where.id === 'b0c7e6d2-7e2a-4f1a-9c3e-000000000002',
  )
  assert.ok(crawl)
  assert.equal(crawl.create.name, 'deep-agent-crawl')
  assert.equal(crawl.create.label, 'deep.agent Crawl')
  assert.equal(crawl.create.vendor, 'deep.agent')
  assert.equal(crawl.create.sourceUrl, 'https://deep.agent')
  assert.equal(crawl.create.protocol, 'sse')
  assert.equal(crawl.create.authMethod, 'bearer')
  assert.deepEqual(crawl.create.defaultTransportConfig, {})

  assert.equal(crawl.update.name, 'deep-agent-crawl')
  assert.equal(crawl.update.label, 'deep.agent Crawl')
  assert.equal(crawl.update.vendor, 'deep.agent')
  assert.equal(crawl.update.sourceUrl, 'https://deep.agent')
})

test('DeepCRM is a managed bearer entry, never a per-user OAuth connection, and its product is linked', async () => {
  const { prisma, upserts, productLinks } = makePrismaStub()
  await seedPublicConnectors(prisma)

  const deepCrm = upserts.find((entry) => entry.where.id === DEEPCRM_CATALOG_ID)
  assert.ok(deepCrm)
  for (const write of [deepCrm.create, deepCrm.update]) {
    assert.equal(write.name, 'deep-crm', 'the catalog name is the product slug')
    assert.equal(write.authMethod, 'bearer')
    assert.deepEqual(write.authConfig, { method: 'bearer' })
    assert.equal(write.locked, false)
    // DeepCRM is a stateless 2026-07-28 server: every connection built from
    // this entry carries the request metadata it requires.
    assert.deepEqual(write.defaultTransportConfig, {
      transport: 'http', url: 'https://api.deepcrm.live/mcp', statelessMcp: true,
    })
  }
  // No other entry opts in: their connectors get the plain client.
  const context7 = upserts.find((entry) => entry.create.name === 'context7')
  assert.deepEqual(context7?.create.defaultTransportConfig, { transport: 'http', url: 'https://mcp.context7.com/mcp' })
  // A fresh database ran the product migration before this entry existed.
  assert.deepEqual(productLinks, [{
    where: { slug: 'deep-crm', mcpCatalogEntryId: null },
    data: { mcpCatalogEntryId: DEEPCRM_CATALOG_ID },
  }])
})

test('a configured DeepCRM endpoint replaces the catalog URL and leaves the team connections alone', async () => {
  // The team connections carry Nessie's app key, which a new endpoint does
  // not invalidate; nothing about them is per-user OAuth any more.
  const { prisma, upserts, instanceWrites } = makePrismaStub()
  await seedPublicConnectors(prisma, 'https://crm.example.com/mcp')
  const deepCrm = upserts.find((entry) => entry.where.id === DEEPCRM_CATALOG_ID)
  assert.deepEqual(deepCrm?.update.defaultTransportConfig, {
    transport: 'http', url: 'https://crm.example.com/mcp', statelessMcp: true,
  })
  assert.deepEqual(instanceWrites, [])
})

/**
 * Scopes outside the existing Xero connector catalog: anything that pays,
 * moves money, journals, runs payroll or reads bank feeds, and the broad
 * `accounting.transactions` scope that grants payments with invoices.
 * Written out here rather than imported, so the seed cannot quietly agree
 * with itself.
 */
const NEVER_REQUESTED = [
  /^accounting\.payments(\.read)?$/,
  /^accounting\.banktransactions(\.read)?$/,
  /^accounting\.manualjournals(\.read)?$/,
  /^accounting\.transactions(\.read)?$/,
  /^accounting\.settings$/,
  /^payroll\./,
  /^bankfeeds/,
  /^finance\./,
  /^paymentservices/,
]

test('the seed writes exactly one Xero entry: first-party, static OAuth, no client, no payment scope', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedPublicConnectors(prisma)

  const xero = upserts.filter((entry) => entry.where.id === XERO_CATALOG_ID || entry.create.name === 'xero')
  assert.equal(xero.length, 1, 'exactly one Xero entry')
  const [entry] = xero
  assert.ok(entry)
  assert.equal(entry.create.organizationId, null, 'instance-wide')
  assert.equal(entry.create.ownerUserId, null)
  for (const write of [entry.create, entry.update]) {
    assert.equal(write.name, 'xero')
    assert.equal(write.label, 'Xero')
    assert.equal(write.visibility, 'public')
    assert.equal(write.status, 'published')
    assert.equal(write.locked, false)
    assert.equal(write.authMethod, 'oauth2')
    assert.deepEqual(write.defaultTransportConfig, { transport: 'first_party', provider: 'xero' })
    assert.equal(McpTransportConfigSchema.safeParse(write.defaultTransportConfig).success, true)
    const auth = McpServerAuthConfigSchema.parse(write.authConfig)
    assert.equal(auth.method, 'oauth2')
    if (auth.method !== 'oauth2') continue
    assert.equal(auth.authorizationUrl, 'https://login.xero.com/identity/connect/authorize')
    assert.equal(auth.tokenUrl, 'https://identity.xero.com/connect/token')
    assert.equal(auth.resourceIndicator, false)
    assert.equal(auth.clientSource, 'operator_or_instance')
    // The client comes from the operator or the person's own app, never a row every member can read.
    assert.equal('clientId' in (write.authConfig as object), false)
    assert.equal('clientSecret' in (write.authConfig as object), false)
    assert.deepEqual(auth.scopes, [
      'openid', 'profile', 'email', 'offline_access',
      'accounting.invoices', 'accounting.contacts', 'accounting.attachments', 'accounting.settings.read',
    ])
    for (const scope of auth.scopes) {
      assert.equal(NEVER_REQUESTED.some((forbidden) => forbidden.test(scope)), false, `${scope} is never requested`)
    }
  }
  // An ordinary catalogue app, connected through the App Store, not a product-managed one.
  assert.equal((MANAGED_PRODUCT_SLUGS as readonly string[]).includes('xero'), false)
})

test('every built-in app is one instance-wide row from the typed list, naming its Integrations page', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedPublicConnectors(prisma)
  assert.ok(BUILTIN_APP_LISTINGS.length > 0)
  assert.equal(new Set(BUILTIN_APP_LISTINGS.map((app) => app.id)).size, BUILTIN_APP_LISTINGS.length)
  assert.equal(new Set(BUILTIN_APP_LISTINGS.map((app) => app.slug)).size, BUILTIN_APP_LISTINGS.length)
  for (const app of BUILTIN_APP_LISTINGS) {
    const rows = upserts.filter((entry) => entry.where.id === app.id)
    assert.equal(rows.length, 1, `${app.slug} is written once`)
    const [entry] = rows
    assert.ok(entry)
    assert.equal(entry.create.organizationId, null)
    assert.equal(entry.create.ownerUserId, null)
    for (const write of [entry.create, entry.update]) {
      assert.equal(write.name, app.name)
      assert.equal(write.label, app.displayName)
      assert.equal(write.description, app.shortDescription)
      assert.equal(write.distribution, 'builtin')
      assert.equal(write.visibility, 'public')
      assert.equal(write.status, 'published')
      assert.deepEqual(write.defaultTransportConfig, { transport: 'builtin', integration: app.integration })
      assert.equal(McpTransportConfigSchema.safeParse(write.defaultTransportConfig).success, true)
      // How its page signs in, and nothing else: no endpoint, no client, no secret.
      assert.equal(write.authMethod, 'oauth2')
      assert.deepEqual(write.authConfig, { method: 'oauth2' })
    }
  }
})

test('seeding twice writes the same rows', async () => {
  const first = makePrismaStub()
  const second = makePrismaStub()
  await seedPublicConnectors(first.prisma)
  await seedPublicConnectors(second.prisma)
  await seedPublicConnectors(second.prisma)
  const builtinIds = new Set(BUILTIN_APP_LISTINGS.map((app) => app.id))
  const builtin = (upserts: UpsertArgs[]) => upserts.filter((entry) => builtinIds.has(entry.where.id))
  const once = builtin(first.upserts)
  const twice = builtin(second.upserts)
  assert.equal(twice.length, once.length * 2)
  // Keyed on fixed ids, so the second run is the same upsert, not a new row.
  assert.deepEqual(twice.slice(0, once.length), once)
  assert.deepEqual(twice.slice(once.length), once)
})
