import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { provisionOnce } from '../src/services/uoa-provisioning-operation.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('provisioning preserves intent and IDs across ambiguous success and failed audit delivery', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Provisioning receipts' } })
  const meta = { requestId: randomUUID(), ipAddress: null, userAgent: null }
  const input = { action: 'organization.created', organizationId: organization.id, userId: randomUUID(),
    idempotencyKey: randomUUID(), name: 'Never stored name', slug: 'never-stored-slug', resourceType: 'organization' }
  const target = { externalOrgId: randomUUID(), externalTeamId: randomUUID() }
  let creates = 0
  try {
    const unknown = async () => { creates += 1; throw new Error('response lost after UOA accepted') }
    await assert.rejects(provisionOnce(prisma, meta, input, unknown), /response lost/)
    await assert.rejects(provisionOnce(prisma, meta, input, unknown), /reconciliation/)
    assert.equal(creates, 1, 'an ambiguous outcome never dispatches twice')

    const known = { ...input, idempotencyKey: randomUUID() }
    await assert.rejects(provisionOnce(prisma, meta, known, async (remember) => {
      creates += 1
      await remember({ externalOrgId: target.externalOrgId })
      throw new Error('default-team read failed')
    }), /default-team/)
    const recovered = await provisionOnce(prisma, meta, known, unknown, async (externalOrgId) => {
      assert.equal(externalOrgId, target.externalOrgId)
      return target
    })
    assert.deepEqual(recovered, target)
    assert.equal(creates, 2)
    await provisionOnce(prisma, meta, known, unknown)
    const entries = await prisma.auditLog.findMany({ where: { organizationId: organization.id } })
    assert.equal(entries.length, 1, 'replay cannot append another success')
    assert.doesNotMatch(JSON.stringify(entries), /Never stored name|never-stored-slug/)

    const auditFailure = { ...input, idempotencyKey: randomUUID() }
    let transactions = 0
    const flaky = new Proxy(prisma, { get(client, property) {
      if (property === '$transaction') return (...args: Parameters<PrismaClient['$transaction']>) => {
        transactions += 1
        if (transactions === 2) throw new Error('audit database unavailable')
        return Reflect.apply(client.$transaction, client, args)
      }
      return Reflect.get(client, property)
    } })
    await assert.rejects(provisionOnce(flaky, meta, auditFailure, async (remember) => {
      creates += 1
      await remember(target)
      return target
    }), /audit database/)
    assert.deepEqual(await provisionOnce(prisma, meta, auditFailure, unknown), target)
    assert.equal(creates, 3, 'failed audit delivery reuses the receipt')
    await assert.rejects(provisionOnce(prisma, meta, { ...auditFailure, name: 'different' }, unknown), /creation input changed/)
  } finally {
    await prisma.uoaProvisioningOperation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.auditLog.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
