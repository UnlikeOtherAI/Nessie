import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { seedPublicConnectors } from '../src/db/seed-connectors.js'

type UpsertArgs = {
  where: { id: string }
  update: Record<string, unknown>
  create: Record<string, unknown>
}

const makePrismaStub = (previousDeepCrmUrl?: string): {
  prisma: PrismaClient
  upserts: UpsertArgs[]
  invalidations: unknown[]
  deletedOverrides: unknown[]
  deletedStates: unknown[]
} => {
  const upserts: UpsertArgs[] = []
  const invalidations: unknown[] = []
  const deletedOverrides: unknown[] = []
  const deletedStates: unknown[] = []
  const prisma = {
    $transaction: async (run: (tx: PrismaClient) => Promise<unknown>) => run(prisma as unknown as PrismaClient),
    organizationMember: {
      findFirst: async () => ({
        userId: '00000000-0000-4000-8000-000000000001',
      }),
    },
    mcpCatalogEntry: {
      findUnique: async () => previousDeepCrmUrl
        ? { defaultTransportConfig: { transport: 'http', url: previousDeepCrmUrl } }
        : null,
      upsert: async (args: UpsertArgs) => {
        upserts.push(args)
        return args.create
      },
    },
    mcpServerInstance: {
      findMany: async () => [{ id: '00000000-0000-4000-8000-000000000009' }],
      updateMany: async (args: unknown) => { invalidations.push(args) },
    },
    mcpServerCredentialOverride: {
      deleteMany: async (args: unknown) => { deletedOverrides.push(args) },
    },
    mcpOAuthState: {
      deleteMany: async (args: unknown) => { deletedStates.push(args) },
    },
  }

  return { prisma: prisma as unknown as PrismaClient, upserts, invalidations,
    deletedOverrides, deletedStates }
}

test('seedPublicConnectors publishes deep.agent crawl as the web scanning template', async () => {
  const { prisma, upserts } = makePrismaStub()

  const result = await seedPublicConnectors(prisma)

  assert.equal(result.seeded, 3)
  const deepCrm = upserts.find((entry) => entry.create.name === 'deep-crm')
  assert.ok(deepCrm)
  assert.equal(deepCrm.create.authMethod, 'oauth2')
  assert.equal(deepCrm.create.locked, false)
  assert.deepEqual(deepCrm.create.defaultTransportConfig, {
    transport: 'http', url: 'https://api.deepcrm.live/mcp',
  })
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

test('configured DeepCRM endpoint replaces the catalog URL and resets old OAuth connections', async () => {
  const { prisma, upserts, invalidations, deletedOverrides, deletedStates } =
    makePrismaStub('https://api.deepcrm.live/mcp')
  await seedPublicConnectors(prisma, 'https://crm.example.com/mcp')
  const deepCrm = upserts.find((entry) => entry.where.id === 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003')
  assert.deepEqual(deepCrm?.update.defaultTransportConfig, {
    transport: 'http', url: 'https://crm.example.com/mcp',
  })
  assert.deepEqual(invalidations, [{
    where: { catalogEntryId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003' },
    data: { lifecycleState: 'pending_setup', credentialRef: null },
  }])
  assert.equal(deletedOverrides.length, 1)
  assert.deepEqual(deletedStates, [{ where: { OR: [{
    payload: { path: ['instanceId'], equals: '00000000-0000-4000-8000-000000000009' },
  }] } }])
})

test('an unchanged DeepCRM endpoint preserves active OAuth connections', async () => {
  const { prisma, invalidations } = makePrismaStub('https://crm.example.com/mcp')
  await seedPublicConnectors(prisma, 'https://crm.example.com/mcp')
  assert.equal(invalidations.length, 0)
})
