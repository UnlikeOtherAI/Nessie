import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'

import { McpServerAuthConfigSchema, McpTransportConfigSchema } from '@nessie/schemas'
import { MANAGED_PRODUCT_SLUGS } from '@nessie/mcp-manage'
import { McpOAuth2AuthConfigSchema } from '@nessie/schemas'

import { API_APP_DEFINITIONS } from '@nessie/api-apps'
import { DEEPCRM_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID, ODOO_CATALOG_ID, seedPublicConnectors, XERO_CATALOG_ID } from '../src/db/seed-connectors.js'
import { BUILTIN_APP_LISTINGS, builtinAppCopy } from '../src/db/builtin-apps.js'

type SeedWrites = {
  where: { id: string }
  update: Record<string, unknown>
  create: Record<string, unknown>
}

type CatalogRow = Record<string, unknown>
type StubOptions = {
  rows?: CatalogRow[]
  beforeUpdate?: (id: string, rows: Map<string, CatalogRow>) => void
}

const makePrismaStub = (options: StubOptions = {}): {
  prisma: PrismaClient
  upserts: SeedWrites[]
  productLinks: unknown[]
  instanceWrites: unknown[]
  rows: Map<string, CatalogRow>
} => {
  // Enforce the database's ID and scoped public-name uniqueness. The writes
  // below group an actual insertion and a later update of that same ID.
  const upserts: SeedWrites[] = []
  const rows = new Map((options.rows ?? []).map(row => [String(row.id), structuredClone(row)]))
  const nameTaken = (row: CatalogRow) => [...rows.values()].some(existing => existing.id !== row.id
    && existing.name === row.name && existing.visibility === 'public' && row.visibility === 'public'
    && existing.organizationId === row.organizationId)
  const nameCollision = () => new Prisma.PrismaClientKnownRequestError('Public catalog name is occupied', {
    clientVersion: 'test', code: 'P2002', meta: { target: ['name'] },
  })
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
      createMany: async (args: { data: CatalogRow; skipDuplicates: boolean }) => {
        assert.equal(args.skipDuplicates, true)
        assert.equal(typeof args.data.id, 'string')
        const row: CatalogRow = { ownedCatalogId: null, ...structuredClone(args.data) }
        const id = String(row.id)
        if (rows.has(id) || nameTaken(row)) return { count: 0 }
        rows.set(id, row)
        upserts.push({ where: { id }, create: structuredClone(args.data), update: {} })
        return { count: 1 }
      },
      updateMany: async (args: { where: CatalogRow; data: CatalogRow }) => {
        assert.deepEqual(Object.keys(args.where).sort(), ['id', 'organizationId', 'ownedCatalogId', 'ownerUserId'])
        const id = String(args.where.id)
        options.beforeUpdate?.(id, rows)
        const row = rows.get(id)
        if (!row || !Object.entries(args.where).every(([key, value]) => row[key] === value)) return { count: 0 }
        const updated = { ...row, ...structuredClone(args.data) }
        if (nameTaken(updated)) throw nameCollision()
        rows.set(id, updated)
        const recorded = upserts.find(write => write.where.id === id)
        if (recorded) recorded.update = structuredClone(args.data)
        else upserts.push({ where: { id }, create: {}, update: structuredClone(args.data) })
        return { count: 1 }
      },
      findFirst: async (args: { where: CatalogRow; select: { id: boolean } }) => {
        assert.deepEqual(args.select, { id: true })
        const row = [...rows.values()].find(row => Object.entries(args.where).every(([key, value]) => row[key] === value))
        return row ? { id: row.id } : null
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

  return { prisma: prisma as unknown as PrismaClient, upserts, productLinks, instanceWrites, rows }
}

const seedBothModes = async (prisma: PrismaClient, url?: string) => {
  const created = await seedPublicConnectors(prisma, url)
  await seedPublicConnectors(prisma, url)
  return created
}

/** Every seeded row: six of Nessie's own connectors and one per shipped API app definition. */
const SEEDED = 6 + API_APP_DEFINITIONS.length + BUILTIN_APP_LISTINGS.length

test('Odoo and Google Analytics seed first-party transports with scoped credentials', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedBothModes(prisma)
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

test('each API app is seeded from its definition as a first-party api row with its key placement', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedBothModes(prisma)
  for (const definition of API_APP_DEFINITIONS) {
    const entry = upserts.find(row => row.where.id === definition.catalogId)
    assert.ok(entry, definition.slug)
    for (const write of [entry.create, entry.update]) {
      assert.deepEqual(write.defaultTransportConfig, { transport: 'first_party', provider: 'api', definition: definition.slug })
      assert.equal(McpTransportConfigSchema.safeParse(write.defaultTransportConfig).success, true)
      assert.deepEqual([write.name, write.label, write.vendor, write.sourceUrl],
        [definition.slug, definition.name, definition.vendor, definition.documentation])
      assert.deepEqual([write.visibility, write.status], ['public', 'published'])
      // The catalogue's sign-in vocabulary: a key in the address is a pasted token (`bearer`).
      const { auth } = definition
      const expected = auth.method === 'oauth2'
        ? { authMethod: 'oauth2', authConfig: { method: 'oauth2', authorizationUrl: auth.authorizationUrl,
          tokenUrl: auth.tokenUrl, scopes: auth.scopes, resourceIndicator: false, clientSource: auth.clientSource } }
        : auth.method === 'api_key' ? { authMethod: 'api_key', authConfig: auth }
          : { authMethod: auth.method === 'path_token' ? 'bearer' : auth.method,
            authConfig: { method: auth.method === 'path_token' ? 'bearer' : auth.method } }
      assert.equal(write.authMethod, expected.authMethod, definition.slug)
      assert.deepEqual(McpServerAuthConfigSchema.parse(write.authConfig), expected.authConfig, definition.slug)
    }
  }
})

test('seedPublicConnectors publishes deep.agent crawl as the web scanning template', async () => {
  const { prisma, upserts } = makePrismaStub()

  const result = await seedBothModes(prisma)

  assert.equal(result.seeded, SEEDED)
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
  await seedBothModes(prisma)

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
  assert.deepEqual(productLinks, Array.from({ length: 2 }, () => ({
    where: { slug: 'deep-crm', mcpCatalogEntryId: null },
    data: { mcpCatalogEntryId: DEEPCRM_CATALOG_ID },
  })))
})

test('a configured DeepCRM endpoint replaces the catalog URL and leaves the team connections alone', async () => {
  // The team connections carry Nessie's app key, which a new endpoint does
  // not invalidate; nothing about them is per-user OAuth any more.
  const { prisma, upserts, instanceWrites } = makePrismaStub()
  await seedBothModes(prisma, 'https://crm.example.com/mcp')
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
  await seedBothModes(prisma)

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

const OTHER_ID = '00000000-0000-4000-8000-000000000021'
const retainedRow = (id: string, name: string, extra: CatalogRow = {}): CatalogRow => ({
  id, name, organizationId: null, ownerUserId: null, ownedCatalogId: null, visibility: 'public',
  label: 'Retained catalogue entry', authConfig: { method: 'none' },
  defaultTransportConfig: { transport: 'http', url: 'https://catalog.example/mcp' },
  displayName: 'Locally curated name', curatedFields: ['displayName'], ...extra,
})

for (const adopted of [false, true]) {
  test(`an occupied public name keeps its different identity (${adopted ? 'adopted' : 'local'})`, async () => {
    const original = retainedRow(OTHER_ID, 'odoo', { ownedCatalogId: adopted ? 'catalog:odoo' : null })
    const { prisma, rows, instanceWrites } = makePrismaStub({ rows: [original] })
    assert.equal((await seedBothModes(prisma)).seeded, SEEDED - 1)
    assert.deepEqual(rows.get(OTHER_ID), original, 'neither transport nor curation belongs to the seed')
    assert.equal(rows.has(ODOO_CATALOG_ID), false, 'a name collision never creates a second identity')
    assert.deepEqual(instanceWrites, [], 'existing connections retain their catalog reference')
  })
}

test('private and organization-public names do not suppress an instance-global seed', async () => {
  const privateRow = retainedRow(OTHER_ID, 'odoo', { visibility: 'private',
    organizationId: '00000000-0000-4000-8000-000000000022', ownerUserId: '00000000-0000-4000-8000-000000000023' })
  const orgRow = retainedRow('00000000-0000-4000-8000-000000000024', 'odoo', {
    organizationId: '00000000-0000-4000-8000-000000000022',
  })
  const { prisma, rows } = makePrismaStub({ rows: [privateRow, orgRow] })
  assert.equal((await seedBothModes(prisma)).seeded, SEEDED)
  assert.deepEqual(rows.get(OTHER_ID), privateRow)
  assert.deepEqual(rows.get(String(orgRow.id)), orgRow)
  assert.equal(rows.get(ODOO_CATALOG_ID)?.organizationId, null)
})

test('an adopted canonical ID retains its source-owned material', async () => {
  const original = retainedRow(ODOO_CATALOG_ID, 'odoo', { ownedCatalogId: 'catalog:odoo' })
  const { prisma, rows } = makePrismaStub({ rows: [original] })
  assert.equal((await seedBothModes(prisma)).seeded, SEEDED - 1)
  assert.deepEqual(rows.get(ODOO_CATALOG_ID), original)
})

test('adoption between insert and update fences the seed write', async () => {
  const original = retainedRow(ODOO_CATALOG_ID, 'odoo')
  const adopted = { ...original, ownedCatalogId: 'catalog:odoo', label: 'Published catalogue label' }
  const { prisma, rows } = makePrismaStub({ rows: [original], beforeUpdate: (id, current) => {
    if (id === ODOO_CATALOG_ID) current.set(id, structuredClone(adopted))
  } })
  assert.equal((await seedPublicConnectors(prisma)).seeded, SEEDED - 1)
  assert.deepEqual(rows.get(ODOO_CATALOG_ID), adopted)
})

test('a canonical ID assigned to a tenant is never republished by the seed', async () => {
  const original = retainedRow(ODOO_CATALOG_ID, 'odoo', { visibility: 'private',
    organizationId: '00000000-0000-4000-8000-000000000022', ownerUserId: '00000000-0000-4000-8000-000000000023' })
  const { prisma, rows } = makePrismaStub({ rows: [original] })
  assert.equal((await seedPublicConnectors(prisma)).seeded, SEEDED - 1)
  assert.deepEqual(rows.get(ODOO_CATALOG_ID), original)
})

test('a renamed canonical row cannot take an occupied public name back', async () => {
  const renamed = retainedRow(ODOO_CATALOG_ID, 'renamed-odoo')
  const occupied = retainedRow(OTHER_ID, 'odoo', { ownedCatalogId: 'catalog:other-odoo' })
  const { prisma, rows } = makePrismaStub({ rows: [renamed, occupied] })
  assert.equal((await seedBothModes(prisma)).seeded, SEEDED - 1)
  assert.deepEqual(rows.get(ODOO_CATALOG_ID), renamed)
  assert.deepEqual(rows.get(OTHER_ID), occupied)
})

test('an occupied DeepCRM name does not link the product to another identity or a missing row', async () => {
  const original = retainedRow(OTHER_ID, 'deep-crm', { ownedCatalogId: 'catalog:deep-crm' })
  const { prisma, rows, productLinks } = makePrismaStub({ rows: [original] })
  assert.equal((await seedBothModes(prisma)).seeded, SEEDED - 1)
  assert.deepEqual(rows.get(OTHER_ID), original)
  assert.equal(rows.has(DEEPCRM_CATALOG_ID), false)
  assert.deepEqual(productLinks, [])
})

test('unrelated database errors remain visible', async () => {
  const error = new Prisma.PrismaClientKnownRequestError('Another unique constraint failed', {
    clientVersion: 'test', code: 'P2002', meta: { target: ['slug'] },
  })
  const { prisma } = makePrismaStub({ rows: [retainedRow(ODOO_CATALOG_ID, 'odoo')], beforeUpdate: () => { throw error } })
  await assert.rejects(seedPublicConnectors(prisma), candidate => candidate === error)
})

test('every built-in app is one instance-wide row from the typed list, naming its Integrations page', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedBothModes(prisma)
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
      assert.equal(write.description, builtinAppCopy(app, { slackPostingEnabled: false }).shortDescription)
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

test('the Slack row offers posting only once the operator has enabled it', async () => {
  const slack = BUILTIN_APP_LISTINGS.find((app) => app.slug === 'slack')
  assert.ok(slack?.untilEnabled)
  for (const slackPostingEnabled of [false, true]) {
    const { prisma, upserts } = makePrismaStub()
    await seedPublicConnectors(prisma, undefined, { slackPostingEnabled })
    const written = upserts.find((entry) => entry.where.id === slack.id)?.create.description
    assert.equal(written, slackPostingEnabled ? slack.shortDescription : slack.untilEnabled.shortDescription)
  }
})

test('seeding twice keeps one row per built-in app with the same material', async () => {
  const { prisma, upserts } = makePrismaStub()
  await seedBothModes(prisma)
  for (const app of BUILTIN_APP_LISTINGS) {
    const writes = upserts.filter((entry) => entry.where.id === app.id)
    assert.equal(writes.length, 1, `${app.slug} is one row`)
    const [entry] = writes
    assert.ok(entry)
    // The second run updates the row the first created, with the same material.
    const material: Record<string, unknown> = { ...entry.create }
    for (const key of ['id', 'organizationId', 'ownerUserId', 'createdBy']) delete material[key]
    assert.deepEqual(entry.update, material)
  }
})
