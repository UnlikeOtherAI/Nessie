import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  CommsMailboxSyncClaimLostError,
  syncCommsMailboxEndpoint,
} from '@nessie/team-admin'

import { enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const emptyPage = { items: [] }
const listEmpty = (async () => emptyPage)
  as typeof import('@nessie/team-admin').listConnectedMailThreads

databaseTest('history refresh reads cursor after acquiring the endpoint claim', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const { prisma, endpointId, organizationId, memberId } = fixture
    let advanced = false
    const delayed = prisma.$extends({ query: { commsEndpoint: {
      async findFirst({ args, query }) {
        const result = await query(args)
        if (!advanced && result?.id === endpointId) {
          advanced = true
          await prisma.commsEndpoint.update({
            where: { id: endpointId },
            data: { historyCursor: 'newer-owner-cursor' },
          })
        }
        return result
      },
    } } }) as unknown as PrismaClient
    let cursor: string | undefined
    await syncCommsMailboxEndpoint(delayed, {
      endpointId, organizationId, actorUserId: memberId,
      history: true, monitorOnly: true,
    }, {
      encryptionSecret: 'unused', authorizeRead: async () => 'allowed',
      listThreads: (async (_prisma, _actor, input) => {
        cursor = input.cursor
        return emptyPage
      }) as typeof listEmpty,
    })
    assert.equal(cursor, 'newer-owner-cursor')
  })
})

databaseTest('an expired sync cannot replace a newer checkpoint or health', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const { prisma, endpointId, organizationId, memberId } = fixture
    let releaseFirst!: () => void
    let firstEntered!: () => void
    const firstWaiting = new Promise<void>((resolve) => { firstEntered = resolve })
    const release = new Promise<void>((resolve) => { releaseFirst = resolve })
    const input = { endpointId, organizationId, actorUserId: memberId,
      history: true, monitorOnly: true }
    const deps = { encryptionSecret: 'unused', authorizeRead: async () => 'allowed' as const }
    const first = syncCommsMailboxEndpoint(prisma, input, {
      ...deps,
      listThreads: (async () => {
        firstEntered()
        await release
        return emptyPage
      }) as typeof listEmpty,
    })
    await firstWaiting
    const oldClaim = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    assert.ok(oldClaim.syncClaimId)
    await prisma.commsEndpoint.update({
      where: { id: endpointId },
      data: { syncLeaseUntil: new Date(Date.now() - 1_000) },
    })
    const second = await syncCommsMailboxEndpoint(prisma, input, {
      ...deps, listThreads: listEmpty,
    })
    assert.equal(second.importedThreads, 0)
    const newer = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    assert.equal(newer.syncHealthCode, 'healthy')
    assert.ok(newer.historyCompleteAt)
    releaseFirst()
    await assert.rejects(first, CommsMailboxSyncClaimLostError)
    const final = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    assert.deepEqual(final.historyCompleteAt, newer.historyCompleteAt)
    assert.deepEqual(final.lastSyncedAt, newer.lastSyncedAt)
    assert.equal(final.syncHealthCode, 'healthy')
  })
})

databaseTest('manual manager refresh does not clear a distinct monitor denial', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const { prisma, endpointId, organizationId, teamId, outsiderId } = fixture
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    await prisma.commsEndpointGrant.create({ data: {
      endpointId, userId: outsiderId, role: 'manager', grantedByUserId: fixture.memberId,
    } })
    await prisma.commsEndpoint.update({
      where: { id: endpointId },
      data: {
        syncHealthCode: 'monitor_needs_reauthorization',
        lastSyncError: 'The named monitor must reconnect or be replaced.',
      },
    })
    await syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: outsiderId,
      history: false, monitorOnly: false,
    }, {
      encryptionSecret: 'unused', authorizeRead: async () => 'allowed',
      listThreads: listEmpty,
    })
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    assert.ok(endpoint.lastSyncedAt)
    assert.equal(endpoint.syncHealthCode, 'monitor_needs_reauthorization')
    assert.equal(endpoint.lastSyncError, 'The named monitor must reconnect or be replaced.')
  })
})

databaseTest('a revoked named monitor records health within its claim', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const { prisma, endpointId, organizationId, memberId } = fixture
    let providerCalls = 0
    await assert.rejects(() => syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId,
      history: false, monitorOnly: true,
    }, {
      encryptionSecret: 'unused', authorizeRead: async () => 'denied',
      listThreads: (async () => { providerCalls += 1; return emptyPage }) as typeof listEmpty,
    }), /COMMS_MONITOR_REAUTHORIZATION_REQUIRED/)
    assert.equal(providerCalls, 0)
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    assert.equal(endpoint.syncHealthCode, 'monitor_needs_reauthorization')
    assert.equal(endpoint.syncClaimId, null)
  })
})
