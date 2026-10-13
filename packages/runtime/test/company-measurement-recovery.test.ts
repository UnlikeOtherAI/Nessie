import test from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { measureDueCompanyStorage } from '../src/company-storage-measurement.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('failed daily scan keeps its complete snapshot and yields to another due company', async () => {
  const prisma = new PrismaClient()
  const failed = await prisma.organization.create({ data: { name: 'Failed daily measurement' } })
  const healthy = await prisma.organization.create({ data: { name: 'Healthy daily measurement' } })
  try {
    const old = new Date(Date.now() - 3 * 86400_000)
    await prisma.organizationStorageUsage.upsert({ where: { organizationId: failed.id },
      create: { organizationId: failed.id, databaseBytes: 123n, databaseMeasuredAt: old, databaseMeasureVersion: 1 },
      update: { databaseBytes: 123n, databaseMeasuredAt: old, databaseMeasureVersion: 1 } })
    await prisma.organizationStorageUsage.upsert({ where: { organizationId: healthy.id },
      create: { organizationId: healthy.id, databaseBytes: 456n,
        databaseMeasuredAt: new Date(old.getTime() + 1), databaseMeasureVersion: 1 },
      update: { databaseBytes: 456n, databaseMeasuredAt: new Date(old.getTime() + 1), databaseMeasureVersion: 1 } })
    let transactions = 0
    const measuring = Object.create(prisma) as PrismaClient
    Object.defineProperty(measuring, '$transaction', { value: (...args: unknown[]) => {
      transactions++
      if (transactions === 1) return Promise.reject(new Error('database snapshot transport interrupted'))
      return (prisma.$transaction as (...input: unknown[]) => Promise<unknown>)(...args)
    } })
    const completed = await measureDueCompanyStorage(measuring, { limit: 2, organizationIds: [failed.id, healthy.id] })
    assert.deepEqual(completed, [healthy.id])
    const retained = await prisma.organizationStorageUsage.findUniqueOrThrow({ where: { organizationId: failed.id } })
    assert.equal(retained.databaseBytes, 123n)
    assert.equal(retained.databaseMeasuredAt?.getTime(), old.getTime())
    assert.ok(retained.measurementRetryAt && retained.measurementRetryAt.getTime() > Date.now())
    assert.equal(retained.measurementToken, null)
    assert.ok((await prisma.organizationStorageUsage.findUniqueOrThrow({ where: { organizationId: healthy.id } }))
      .databaseMeasuredAt!.getTime() > old.getTime())
    await prisma.organizationStorageUsage.update({ where: { organizationId: failed.id },
      data: { measurementRetryAt: new Date(0) } })
    assert.deepEqual(await measureDueCompanyStorage(prisma, {
      limit: 2, organizationIds: [failed.id, healthy.id],
    }), [failed.id])
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [failed.id, healthy.id] } } })
    await prisma.$disconnect()
  }
})
