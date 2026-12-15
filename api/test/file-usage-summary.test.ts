import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify, { type FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerLedgerRoutes } from '../src/routes/ledger.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-00000000000a'

const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId },
  actionContext: { requestId: 'req-file-usage' },
}

test('file usage summary reports current storage and transfer bytes', async () => {
  const app = Fastify({ logger: false })
  const prisma = {
    attachment: {
      aggregate: async () => ({
        _count: { id: 2 },
        _sum: { sizeBytes: 3072 },
      }),
    },
    connectorUsageEvent: {
      aggregate: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.organizationId, organizationId)
        assert.equal(where.connectorType, 'storage')
        assert.equal(where.unitType, 'bytes')
        return {
          _count: { id: 3 },
          _sum: { units: 6144 },
        }
      },
      groupBy: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.organizationId, organizationId)
        assert.equal(where.connectorType, 'storage')
        assert.equal(where.unitType, 'bytes')
        return [
          { operation: 'download', _count: { id: 2 }, _sum: { units: 4096 } },
          { operation: 'upload', _count: { id: 1 }, _sum: { units: 2048 } },
        ]
      },
    },
  } as unknown as PrismaClient

  registerLedgerRoutes(app, {
    prisma,
    requireActorContext: () => actorContext,
    requireOrgAdmin: () => true,
    requireSuperAdmin: async () => true,
  } as unknown as Parameters<typeof registerLedgerRoutes>[1])

  try {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/billing-platform/ledger/files/summary',
    })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data, {
      currentStoredBytes: 3072,
      currentAttachmentCount: 2,
      totalTransferBytes: 6144,
      totalTransferEvents: 3,
      uploadBytes: 2048,
      downloadBytes: 4096,
      breakdowns: [
        { key: 'download', bytes: 4096, events: 2 },
        { key: 'upload', bytes: 2048, events: 1 },
      ],
    })
  } finally {
    await app.close()
  }
})

test('ordinary organisation managers cannot read private operator telemetry or pricing', async () => {
  const app = Fastify({ logger: false })
  registerLedgerRoutes(app, {
    prisma: {} as PrismaClient,
    requireActorContext: () => actorContext,
    requireOrgAdmin: () => true,
    requireSuperAdmin: async (_actor: AuthorizedActionContext, reply: FastifyReply) => {
      reply.code(403).send({ error: 'FORBIDDEN' })
      return false
    },
  } as unknown as Parameters<typeof registerLedgerRoutes>[1])

  try {
    for (const [method, url] of [
      ['GET', '/api/v1/billing-platform/ledger/usage'],
      ['GET', '/api/v1/billing-platform/ledger/tokens/summary'],
      ['GET', '/api/v1/billing-platform/ledger/files/summary'],
      ['GET', '/api/v1/billing-platform/ledger/tokens/pricing'],
      ['POST', '/api/v1/billing-platform/ledger/tokens/pricing/sync'],
      ['GET', '/api/v1/billing-platform/ledger/budgets'],
      ['PUT', '/api/v1/billing-platform/ledger/budget'],
      ['DELETE', '/api/v1/billing-platform/ledger/budget'],
    ] as const) {
      const response = await app.inject({ method, url })
      assert.equal(response.statusCode, 403, `${method} ${url}`)
    }
  } finally {
    await app.close()
  }
})

test('storage quota edits preserve private budget settings and reject another team project', async () => {
  const app = Fastify({ logger: false })
  const selectedTeam = '00000000-0000-4000-8000-000000000002'
  const projectId = '00000000-0000-4000-8000-000000000003'
  const writes: Array<Record<string, unknown>> = []
  const prisma = {
    project: { findMany: async () => [{ id: projectId, name: 'Selected project' }] },
    budget: {
      upsert: async (args: { update: Record<string, unknown> }) => { writes.push(args.update); return {} },
    },
  } as unknown as PrismaClient
  registerLedgerRoutes(app, {
    prisma,
    requireActorContext: () => ({ ...actorContext,
      tenant: { ...actorContext.tenant, teamId: selectedTeam } }),
    requireOrgAdmin: () => true,
    requireSuperAdmin: async () => false,
  } as unknown as Parameters<typeof registerLedgerRoutes>[1])
  try {
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/billing-platform/storage/quotas',
      payload: { scopeType: 'project', scopeId: projectId, limitBytes: '1073741824' } })
    assert.equal(saved.statusCode, 200)
    assert.deepEqual(writes, [{ storageLimitBytes: 1073741824n }])
    const denied = await app.inject({ method: 'PUT', url: '/api/v1/billing-platform/storage/quotas',
      payload: { scopeType: 'project', scopeId: '00000000-0000-4000-8000-000000000004',
        limitBytes: '1073741824' } })
    assert.equal(denied.statusCode, 403)
    assert.equal(writes.length, 1)
  } finally {
    await app.close()
  }
})
