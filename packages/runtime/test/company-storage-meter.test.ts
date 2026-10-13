import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { readCompanyStorageUsage } from '../src/company-storage.js'
import { companyContentMeasurementSql } from '../src/company-storage-measurement.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('company meter counts Unicode content and binary ownership without another company', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherId = randomUUID()
  try {
    await prisma.organization.createMany({ data: [
      { id: organizationId, name: '測量 👋 Příliš žluťoučký' },
      { id: otherId, name: 'Not counted '.repeat(1000) },
    ] })
    const setup = async (id: string) => {
      const project = await prisma.project.create({ data: { organizationId: id, name: 'Owned project' } })
      const team = await prisma.team.create({ data: { projectId: project.id, name: 'Owned team' } })
      const channel = await prisma.channel.create({ data: {
        organizationId: id, projectId: project.id, teamId: team.id, label: 'Owned chat', slug: 'owned-chat',
      } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      const space = await prisma.knowledgeSpace.create({ data: {
        organizationId: id, projectId: project.id, name: 'Owned documents', createdBy: 'storage-test',
      } })
      const page = await prisma.knowledgePage.create({ data: {
        organizationId: id, projectId: project.id, spaceId: space.id, title: 'Saved workbook',
        createdBy: 'storage-test', kind: 'spreadsheet',
      } })
      return { thread, page }
    }
    const own = await setup(organizationId)
    const other = await setup(otherId)
    const baseline = await prisma.$queryRaw<Array<{ bytes: bigint }>>(companyContentMeasurementSql(organizationId))
    const old = new Date('2020-01-01T00:00:00Z')
    await prisma.message.createMany({ data: [
      { threadId: own.thread.id, role: 'user', content: 'Hidden history 測量 👋', createdAt: old },
      { threadId: own.thread.id, role: 'user', content: 'Soft-deleted history kept', createdAt: old, deletedAt: old },
      { threadId: other.thread.id, role: 'user', content: 'Foreign content '.repeat(1000), createdAt: old },
    ] })
    const binary = new Uint8Array([0, 255, 128, 1, 2, 3])
    await prisma.spreadsheetHead.createMany({ data: [
      { organizationId, pageId: own.page.id, engineVersion: 'fixture', hotSnapshot: binary, sheetNames: ['測量'] },
      { organizationId: otherId, pageId: other.page.id, engineVersion: 'fixture',
        hotSnapshot: new Uint8Array(4096), sheetNames: ['Foreign'] },
    ] })
    // Independent exact expectation exercises the real chat ownership joins and
    // counts raw binary bytes, without counting PostgreSQL's hex bytea rendering.
    const added = await prisma.$queryRaw<Array<{ bytes: bigint }>>`
      SELECT SUM(bytes)::bigint AS bytes FROM (
        SELECT octet_length(to_jsonb(m)::text)::bigint AS bytes FROM messages m
        JOIN threads t ON t.id = m.thread_id JOIN channels c ON c.id = t.channel_id
        WHERE c.organization_id = ${organizationId}::uuid
        UNION ALL
        SELECT octet_length((to_jsonb(s) - 'hot_snapshot')::text)::bigint
          + octet_length(s.hot_snapshot) FROM spreadsheet_heads s
        WHERE s.organization_id = ${organizationId}::uuid
      ) content`
    const measured = await prisma.$queryRaw<Array<{ bytes: bigint }>>(companyContentMeasurementSql(organizationId))
    assert.equal(measured[0]?.bytes, baseline[0]!.bytes + added[0]!.bytes)
    assert.ok(added[0]!.bytes > BigInt(binary.byteLength))
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherId] } } })
    await prisma.$disconnect()
  }
})

databaseTest('blob events update one immediate counter atomically and rollback together', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherId = randomUUID()
  const actorId = randomUUID()
  const event = (deltaBytes: bigint) => ({
    actorId, deltaBytes, operation: deltaBytes < 0n ? 'delete' : 'store',
    occurredAt: new Date(), organizationId,
  })
  try {
    await prisma.organization.createMany({ data: [
      { id: organizationId, name: 'Immediate blob accounting' }, { id: otherId, name: 'Move destination' },
    ] })
    await Promise.all(Array.from({ length: 8 }, () => prisma.storageUsageEvent.create({ data: event(100n) })))
    assert.equal((await readCompanyStorageUsage(prisma, organizationId))?.blobBytes, 800n)
    await assert.rejects(prisma.$transaction(async tx => {
      await tx.storageUsageEvent.create({ data: event(500n) })
      throw new Error('simulated crash before commit')
    }))
    assert.equal((await readCompanyStorageUsage(prisma, organizationId))?.blobBytes, 800n)
    await prisma.storageUsageEvent.create({ data: event(-100n) })
    const current = await readCompanyStorageUsage(prisma, organizationId)
    assert.equal(current?.blobBytes, 700n)
    assert.equal(current?.revision, 9n)
    assert.equal(current?.databaseBytes, null, 'Unknown database bytes must not become zero.')
    await prisma.storageUsageEvent.create({ data: event(100n) })
    assert.equal((await readCompanyStorageUsage(prisma, organizationId))?.blobBytes, 800n, 'Restored bytes count again.')
    await prisma.$transaction(async tx => {
      await tx.storageUsageEvent.create({ data: event(-300n) })
      await tx.storageUsageEvent.create({ data: { ...event(300n), organizationId: otherId } })
    })
    assert.equal((await readCompanyStorageUsage(prisma, organizationId))?.blobBytes, 500n)
    assert.equal((await readCompanyStorageUsage(prisma, otherId))?.blobBytes, 300n)
    const beforeFailure = await prisma.storageUsageEvent.count({ where: { organizationId } })
    await assert.rejects(prisma.storageUsageEvent.create({ data: event(-501n) }))
    assert.equal((await readCompanyStorageUsage(prisma, organizationId))?.blobBytes, 500n)
    assert.equal(await prisma.storageUsageEvent.count({ where: { organizationId } }), beforeFailure)
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherId] } } })
    await prisma.$disconnect()
  }
})
