import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { listFeedback } from '../src/services/feedback.js'
import { listPricingProfiles } from '../src/services/pricing-profiles.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('personal feedback pages forward and backward across tied timestamps without leaking other people or organisations', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherOrganizationId = randomUUID()
  const userId = randomUUID()
  const otherUserId = randomUUID()
  const createdAt = new Date('2026-10-02T10:00:00Z')
  try {
    await prisma.organization.createMany({
      data: [organizationId, otherOrganizationId].map((id) => ({ id, name: id })),
    })
    await prisma.user.createMany({ data: [userId, otherUserId].map((id) => ({ id, displayName: id, email: `${id}@example.test` })) })
    const ids = Array.from({ length: 23 }, () => randomUUID()).sort().reverse()
    await prisma.feedback.createMany({ data: [
      ...ids.map((id) => ({ id, organizationId, userId, title: id, body: 'Visible personal feedback', createdAt })),
      { organizationId, userId: otherUserId, title: 'Foreign person', body: 'Must stay private', createdAt },
      { organizationId: otherOrganizationId, userId, title: 'Foreign organisation', body: 'Must stay private', createdAt },
    ] })
    const owner = { organizationId, userId, teamId: randomUUID() }
    const first = await listFeedback(prisma, owner, { limit: 10 })
    assert.equal(first.meta.total, 23)
    assert.deepEqual(first.data.map((row) => row.id), ids.slice(0, 10))
    const second = await listFeedback(prisma, owner, { limit: 10, cursor: first.meta.nextCursor! })
    assert.deepEqual(second.data.map((row) => row.id), ids.slice(10, 20))
    const previous = await listFeedback(prisma, owner, { limit: 10, cursor: second.meta.prevCursor!, direction: 'backward' })
    assert.deepEqual(previous.data.map((row) => row.id), ids.slice(0, 10))
    const last = await listFeedback(prisma, owner, { limit: 10, cursor: second.meta.nextCursor! })
    assert.deepEqual(last.data.map((row) => row.id), ids.slice(20))
    assert.equal(last.meta.hasMore, false)
    // Personal feedback history is intentionally unchanged by selected-team switching.
    const switched = await listFeedback(prisma, { ...owner, teamId: randomUUID() }, { limit: 10 })
    assert.deepEqual(switched.data, first.data)
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
    await prisma.$disconnect()
  }
})

dbTest('active model prices have bounded stable pages including owner overrides and excluding expired and foreign prices', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherOrganizationId = randomUUID()
  const effectiveFrom = new Date('2026-10-02T10:00:00Z')
  try {
    await prisma.organization.createMany({
      data: [organizationId, otherOrganizationId].map((id) => ({ id, name: id })),
    })
    const ids = Array.from({ length: 12 }, () => randomUUID()).sort().reverse()
    await prisma.modelPricingProfile.createMany({ data: [
      ...ids.map((id, index) => ({ id, organizationId, provider: 'test', modelPattern: `model-${index}`,
        source: index === 0 ? 'org_override' : 'provider_default', effectiveFrom })),
      { organizationId, provider: 'test', modelPattern: 'expired', source: 'manual', effectiveFrom, effectiveTo: effectiveFrom },
      { organizationId: otherOrganizationId, provider: 'test', modelPattern: 'foreign', source: 'manual', effectiveFrom },
    ] })
    const first = await listPricingProfiles(prisma, organizationId, { limit: 10 })
    assert.equal(first.meta.total, 12)
    assert.deepEqual(first.data.map((row) => row.profileId), ids.slice(0, 10))
    assert.equal(first.data[0]!.source, 'org_override')
    const second = await listPricingProfiles(prisma, organizationId, { limit: 10, cursor: first.meta.nextCursor! })
    assert.deepEqual(second.data.map((row) => row.profileId), ids.slice(10))
    const previous = await listPricingProfiles(prisma, organizationId, { limit: 10, cursor: second.meta.prevCursor!, direction: 'backward' })
    assert.deepEqual(previous.data.map((row) => row.profileId), ids.slice(0, 10))
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
    await prisma.$disconnect()
  }
})
