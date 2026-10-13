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
    const expected = await prisma.$queryRaw<Array<{ bytes: bigint }>>`
      SELECT octet_length(to_jsonb(o)::text)::bigint AS bytes FROM organizations o
      WHERE id = ${organizationId}::uuid`
    const measured = await prisma.$queryRaw<Array<{ bytes: bigint }>>(companyContentMeasurementSql(organizationId))
    assert.equal(measured[0]?.bytes, expected[0]?.bytes)
    assert.ok((measured[0]?.bytes ?? 0n) > 0n)
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherId] } } })
    await prisma.$disconnect()
  }
})

databaseTest('blob events update one immediate counter atomically and rollback together', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const actorId = randomUUID()
  const event = (deltaBytes: bigint) => ({
    actorId, deltaBytes, operation: deltaBytes < 0n ? 'delete' : 'store',
    occurredAt: new Date(), organizationId,
  })
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Immediate blob accounting' } })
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
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
