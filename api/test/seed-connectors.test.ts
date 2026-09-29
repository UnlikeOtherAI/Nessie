import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { DEEPCRM_CATALOG_ID, seedPublicConnectors } from '../src/db/seed-connectors.js'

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

test('seedPublicConnectors publishes deep.agent crawl as the web scanning template', async () => {
  const { prisma, upserts } = makePrismaStub()

  const result = await seedPublicConnectors(prisma)

  assert.equal(result.seeded, 3)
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
