import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'
import {
  reconcileUoaBillingAttentionAlerts,
  reserveUoaBillingAttentionGeneration,
} from '../src/services/uoa-billing-alerts.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const deferred = <T = void>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

runDatabaseTest('overlapping credits reads reconcile attention in reserved order across database clients', async () => {
  const prisma = new PrismaClient()
  const otherApiInstance = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Billing reader', email: `billing-reader-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `billing ${suffix}` } })
  const project = await prisma.project.create({
    data: { name: `billing-project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `billing-team-${suffix}`, projectId: project.id } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })

  const actorContext = {
    actor: { actorId: user.id, actorType: 'user' },
    actionContext: { teamId: team.id },
    tenant: { organizationId: organization.id, teamId: team.id },
  } as never
  const scope = { organizationId: organization.id, teamId: team.id, userId: user.id }

  try {
    const oldAtProvider = deferred<bigint>()
    const bothAtProvider = deferred<void>()
    const releaseOld = deferred<void>()
    const releaseNew = deferred<void>()
    let providerArrivals = 0

    const request = async (
      database: PrismaClient,
      attention: readonly { event_key: string; kind: 'low_credits' }[],
      release: Promise<void>,
      onReserved?: (generation: bigint) => void,
    ) => {
      const generation = await reserveUoaBillingAttentionGeneration(database, actorContext)
      assert.notEqual(generation, undefined)
      providerArrivals += 1
      onReserved?.(generation!)
      if (providerArrivals === 2) bothAtProvider.resolve()
      await release
      await reconcileUoaBillingAttentionAlerts(database, actorContext, attention, generation)
    }

    const staleWarning = request(
      prisma,
      [{ event_key: 'low-balance', kind: 'low_credits' }],
      releaseOld.promise,
      (generation) => oldAtProvider.resolve(generation),
    )
    const oldGeneration = await oldAtProvider.promise
    const newerEmpty = request(otherApiInstance, [], releaseNew.promise)
    await bothAtProvider.promise
    const cursor = await prisma.billingAttentionReconciliation.findUniqueOrThrow({
      where: {
        organizationId_teamId_userId: {
          organizationId: organization.id,
          teamId: team.id,
          userId: user.id,
        },
      },
    })
    assert.ok(cursor.generation > oldGeneration, 'both reads reached the upstream boundary with ordered tickets')

    releaseNew.resolve()
    await newerEmpty
    releaseOld.resolve()
    await staleWarning
    assert.equal(await prisma.userAlert.count({
      where: {
        organizationId: organization.id,
        userId: user.id,
        billingTeamId: team.id,
        kind: 'billing_attention',
      },
    }), 0,
      'the late older warning cannot restore an alert removed by the newer empty projection')

    // Seed a current notice, then simulate an older clear behind a newer read
    // whose UOA request fails. Since no snapshot was received, the latest read
    // performs no reconciliation and the stale clear must not delete the row.
    const seedGeneration = await reserveUoaBillingAttentionGeneration(prisma, actorContext)
    await reconcileUoaBillingAttentionAlerts(
      prisma, actorContext, [{ event_key: 'existing-warning', kind: 'low_credits' }], seedGeneration,
    )
    const olderClearGeneration = await reserveUoaBillingAttentionGeneration(prisma, actorContext)
    const failedLatestGeneration = await reserveUoaBillingAttentionGeneration(prisma, actorContext)
    assert.ok(failedLatestGeneration! > olderClearGeneration!)
    await reconcileUoaBillingAttentionAlerts(prisma, actorContext, [], olderClearGeneration)
    assert.equal(await prisma.userAlert.count({
      where: {
        organizationId: organization.id,
        userId: user.id,
        billingTeamId: team.id,
        kind: 'billing_attention',
        eventKey: `billing-attention:${team.id}:existing-warning`,
      },
    }), 1, 'a failed newest read conservatively retains the last known alert')

    const visibleBeforeRemoval = await prisma.userAlert.findMany({
      where: { AND: [visibleUserAlertWhere({ ...scope }), { billingTeamId: team.id, kind: 'billing_attention' }] },
    })
    assert.equal(visibleBeforeRemoval.length, 1)
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
    const visibleAfterRemoval = await prisma.userAlert.findMany({
      where: { AND: [visibleUserAlertWhere({ ...scope }), { billingTeamId: team.id, kind: 'billing_attention' }] },
    })
    assert.equal(visibleAfterRemoval.length, 0, 'the ordering cursor grants no alert access after team removal')
    assert.equal(await prisma.billingAttentionReconciliation.count({ where: scope }), 1,
      'the cursor is ordering metadata, not a membership grant')
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
    await otherApiInstance.$disconnect()
  }
})
