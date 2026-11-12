import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { UoaRosterUnavailableError } from '@nessie/team-admin'
import { provisionOnce, type ProvisioningRecovery } from '../src/services/uoa-provisioning-operation.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('creation recovery retains its origin before dispatch and recovers lost replies without a new intent', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Creation recovery fixture' } })
  const input = { action: 'organization.external_created', organizationId: organization.id, userId: randomUUID(),
    idempotencyKey: randomUUID(), name: 'A requested organisation', resourceType: 'organization' }
  const meta = { requestId: randomUUID(), ipAddress: null, userAgent: null }
  const target = { externalOrgId: randomUUID(), externalTeamId: randomUUID() }
  const origin = { version: 1 as const, registrationId: randomUUID(), baseUrl: 'https://uoa.example.test',
    domain: 'product.example.test', configUrl: 'https://product.example.test/auth/config', actorDigest: 'original-assurance' }
  let remote: typeof target | null = null
  let creates = 0
  let lookups = 0
  let dispatchKey: string | undefined
  const recovery: ProvisioningRecovery = { origin, lookup: async (key) => {
    lookups += 1
    const intent = await prisma.uoaProvisioningOperation.findUniqueOrThrow({ where: { id: key } })
    assert.deepEqual(intent.recoveryOrigin, origin, 'the exact contract is committed before external work')
    return remote
  } }
  const create = async (_remember: unknown, key: string) => {
    creates += 1
    dispatchKey = key
    remote = target
    throw new UoaRosterUnavailableError('reply was lost after upstream commit')
  }
  try {
    assert.deepEqual(await provisionOnce(prisma, meta, input, create, undefined, recovery), target)
    assert.equal(creates, 1)
    assert.equal(lookups, 2, 'lost response is resolved through the original read-only status')
    const firstClient = new PrismaClient()
    try {
      assert.deepEqual(await provisionOnce(firstClient, meta, input, create, undefined, recovery), target)
    } finally { await firstClient.$disconnect() }
    assert.equal(creates, 1, 'another API process uses the same committed outcome')
    const rows = await prisma.uoaProvisioningOperation.findMany({ where: { organizationId: organization.id } })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, dispatchKey)
    assert.equal(await prisma.auditLog.count({ where: { organizationId: organization.id } }), 1)
    for (const changed of [{ ...origin, registrationId: randomUUID() }, { ...origin, actorDigest: 'another-login' },
      { ...origin, baseUrl: 'https://different.example.test' }]) {
      const before = lookups
      await assert.rejects(provisionOnce(prisma, meta, input, create, undefined, { ...recovery, origin: changed }),
        (error: { upstreamCode?: string }) => error.upstreamCode === 'CREATION_REGISTRATION_CHANGED')
      assert.equal(lookups, before, 'changed custody cannot even query or redispatch the original operation')
    }
    await assert.rejects(prisma.uoaProvisioningOperation.update({ where: { id: dispatchKey! },
      data: { recoveryOrigin: { ...origin, actorDigest: 'replacement' } } }), /immutable/)

    const legacy = { ...input, idempotencyKey: randomUUID() }
    await assert.rejects(provisionOnce(prisma, meta, legacy, async () => { throw new Error('historical unkeyed loss') }))
    await assert.rejects(provisionOnce(prisma, meta, legacy, create, undefined, recovery), /reconciliation/)
    assert.equal(creates, 1, 'a legacy unknown result never acquires a fabricated replay contract')

    const beforeSend = { ...input, idempotencyKey: randomUUID() }
    const unavailable: ProvisioningRecovery = { origin, lookup: async () => {
      throw new UoaRosterUnavailableError('upstream unavailable before dispatch')
    } }
    await assert.rejects(provisionOnce(prisma, meta, beforeSend, create, undefined, unavailable), /before dispatch/)
    const retained = await prisma.uoaProvisioningOperation.findFirstOrThrow({
      where: { organizationId: organization.id, idempotencyKey: beforeSend.idempotencyKey },
    })
    remote = null
    const afterRestart = await provisionOnce(prisma, meta, beforeSend, async (_remember, key) => {
      assert.equal(key, retained.id)
      creates += 1
      return target
    }, undefined, recovery)
    assert.deepEqual(afterRestart, target)
    assert.equal(creates, 2)
  } finally {
    await prisma.uoaProvisioningOperation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.auditLog.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
