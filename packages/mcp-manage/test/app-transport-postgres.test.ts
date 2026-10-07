import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { updateCustomCatalogTransport } from '../src/index.js'

const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

const actor = (organizationId: string, userId: string): AuthorizedActionContext => ({
  tenant: { organizationId },
  actor: { actorId: userId, actorType: 'user', roles: [] },
  actionContext: {},
}) as unknown as AuthorizedActionContext

runIfDatabase('custom transport correction persists at the same endpoint for an existing app', async () => {
  const prisma = new PrismaClient()
  const stamp = randomUUID()
  const org = await prisma.organization.create({ data: { name: `transport ${stamp}` } })
  const owner = await prisma.user.create({
    data: { email: `owner-${stamp}@transport.test`, displayName: 'Fixture owner' },
  })
  const other = await prisma.user.create({
    data: { email: `other-${stamp}@transport.test`, displayName: 'Fixture other' },
  })
  const endpoint = 'https://1.1.1.1/mcp'
  const entry = await prisma.mcpCatalogEntry.create({
    data: {
      // Existing Add custom app rows inherited the old Prisma source default.
      appSource: 'nessie',
      authMethod: 'none',
      createdBy: owner.id,
      defaultTransportConfig: { transport: 'sse', url: endpoint, headers: { 'X-Fixture': 'unchanged' } },
      description: '',
      label: 'Fixture custom app',
      name: `fixture-${stamp}`,
      organizationId: org.id,
      ownerUserId: owner.id,
      protocol: 'sse',
      status: 'published',
      visibility: 'public',
    },
  })
  try {
    await assert.rejects(
      () => updateCustomCatalogTransport(prisma, actor(org.id, other.id), entry.id, 'http'),
      /permission/i,
    )
    const updated = await updateCustomCatalogTransport(prisma, actor(org.id, owner.id), entry.id, 'http')
    assert.equal(updated?.protocol, 'http')
    const stored = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: entry.id } })
    assert.deepEqual(stored.defaultTransportConfig, {
      transport: 'http', url: endpoint, headers: { 'X-Fixture': 'unchanged' },
    })
  } finally {
    await prisma.mcpCatalogEntry.delete({ where: { id: entry.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})
