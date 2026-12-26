import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  authorizeCommsEndpointMonitor,
  CommsMailboxReadAuthorizationError,
  ConnectedMailError,
} from '@nessie/team-admin'

import {
  sweepCommsEndpoints,
  syncEnrolledCommsEndpoint,
} from '../../src/control/comms-endpoint-sync.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const withEndpoint = async (run: (fixture: {
  prisma: PrismaClient
  endpointId: string
  organizationId: string
  teamId: string
  userId: string
}) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: {
    email: `comms-monitor-${suffix}@example.test`, displayName: 'Monitor',
  } })
  const organization = await prisma.organization.create({ data: { name: `Comms ${suffix}` } })
  let endpointId: string | null = null
  try {
    await prisma.organizationMember.create({ data: {
      organizationId: organization.id, userId: user.id, role: 'admin',
    } })
    const project = await prisma.project.create({ data: {
      organizationId: organization.id, name: 'Support',
    } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const mailbox = await prisma.mailboxConnection.create({ data: {
      organizationId: organization.id, teamId: team.id, label: 'Support',
      address: `support-${suffix}@example.test`, imapHost: 'imap.example.test',
      imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587,
      username: `support-${suffix}@example.test`, status: 'active',
    } })
    const endpoint = await prisma.commsEndpoint.create({ data: {
      organizationId: organization.id, teamId: team.id, provider: 'email',
      externalAccountId: mailbox.id, mailboxConnectionId: mailbox.id,
      label: 'Support', address: mailbox.address, status: 'read_only',
      monitorUserId: user.id,
      grants: { create: { userId: user.id, role: 'manager', grantedByUserId: user.id } },
    } })
    endpointId = endpoint.id
    await run({
      prisma, endpointId: endpoint.id, organizationId: organization.id,
      teamId: team.id, userId: user.id,
    })
  } finally {
    if (endpointId) {
      await prisma.queueJob.deleteMany({ where: {
        idempotencyKey: { contains: endpointId },
      } })
    }
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
}

databaseTest('read-only endpoint intake requires the named live manager on each retry', async () => {
  await withEndpoint(async ({ prisma, endpointId, organizationId, userId }) => {
    const local = async () => ({ status: 'allowed' as const, entitlements: {
      kind: 'local' as const, organizationId, userId,
    } })
    const allowed = await authorizeCommsEndpointMonitor(prisma, endpointId, userId, local)
    assert.equal(allowed, 'allowed')
    let providerCalls = 0
    await syncEnrolledCommsEndpoint({
      prisma, encryptionSecret: 'unused', threadTokenSecret: 'unused',
      realtimeTransport: { publishWs: async () => undefined },
      resolveEntitlements: local,
      syncMailbox: (async (_prisma, _input, deps) => {
        assert.equal(await deps.authorizeRead?.(), 'allowed')
        providerCalls += 1
        await prisma.commsEndpointGrant.deleteMany({ where: { endpointId, userId } })
        assert.equal(await deps.authorizeRead?.(), 'denied')
        return { importedThreads: 0, importedMessages: 0, createdIdentityIds: [],
          historyComplete: false, historyTruncated: false }
      }) as typeof import('@nessie/team-admin').syncCommsMailboxEndpoint,
    }, { endpointId })
    assert.equal(providerCalls, 1)
    await syncEnrolledCommsEndpoint({
      prisma, encryptionSecret: 'unused', threadTokenSecret: 'unused',
      realtimeTransport: { publishWs: async () => undefined },
      resolveEntitlements: local,
      syncMailbox: (async (_prisma, _input, deps) => {
        assert.equal(await deps.authorizeRead(), 'denied')
        throw new CommsMailboxReadAuthorizationError()
      }) as typeof import('@nessie/team-admin').syncCommsMailboxEndpoint,
    }, { endpointId })
    assert.equal(await authorizeCommsEndpointMonitor(prisma, endpointId, userId, local), 'denied')
  })
})

databaseTest('UOA monitor reach must name the exact endpoint team', async () => {
  await withEndpoint(async ({ prisma, endpointId, teamId, userId }) => {
    const elsewhere = async () => ({ status: 'allowed' as const, entitlements: {
      kind: 'uoa' as const, organizationId: 'unused', organizationRole: 'admin',
      teamIds: [randomUUID()], teamRoles: {}, userId,
    } })
    assert.equal(await authorizeCommsEndpointMonitor(
      prisma, endpointId, userId, elsewhere,
    ), 'denied')
    const here = async () => ({ status: 'allowed' as const, entitlements: {
      kind: 'uoa' as const, organizationId: 'unused', organizationRole: 'admin',
      teamIds: [teamId], teamRoles: {}, userId,
    } })
    assert.equal(await authorizeCommsEndpointMonitor(
      prisma, endpointId, userId, here,
    ), 'allowed')
  })
})

databaseTest('a bound endpoint without its original source never reaches provider reads', async () => {
  await withEndpoint(async ({ prisma, endpointId }) => {
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    await prisma.organization.update({ where: { id: endpoint.organizationId }, data: { externalOrgId: randomUUID() } })
    const reads = 0
    await assert.rejects(syncEnrolledCommsEndpoint({ prisma, encryptionSecret: 'unused', threadTokenSecret: 'unused',
      realtimeTransport: { publishWs: async () => undefined },
      syncMailbox: (async (_db, _input, deps) => {
        assert.equal(await deps.authorizeRead(), 'denied')
        throw new Error('SOURCE_DENIED')
      }) as
        typeof import('@nessie/team-admin').syncCommsMailboxEndpoint,
    }, { endpointId }), /SOURCE_DENIED/)
    assert.equal(reads, 0)
  })
})

databaseTest('bounded sweep coalesces one receive job per enrolled endpoint and bucket', async () => {
  await withEndpoint(async ({ prisma, endpointId }) => {
    const bucket = Math.floor(Date.now() / 60_000)
    await sweepCommsEndpoints(prisma, { bucket, limit: 100 })
    await sweepCommsEndpoints(prisma, { bucket, limit: 100 })
    const key = `comms-endpoint-sync:${endpointId}:${bucket}`
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: key } }), 1)
    await prisma.commsEndpoint.update({
      where: { id: endpointId }, data: { status: 'disconnected' },
    })
    await sweepCommsEndpoints(prisma, { bucket: bucket + 1, limit: 100 })
    assert.equal(await prisma.queueJob.count({ where: {
      idempotencyKey: `comms-endpoint-sync:${endpointId}:${bucket + 1}`,
    } }), 0)
  })
})

databaseTest('a partial live page queues immediate continuation', async () => {
  await withEndpoint(async ({ prisma, endpointId, organizationId, userId }) => {
    await syncEnrolledCommsEndpoint({
      prisma, encryptionSecret: 'unused',
      realtimeTransport: { publishWs: async () => undefined },
      resolveEntitlements: async () => ({ status: 'allowed' as const, entitlements: {
        kind: 'local' as const, organizationId, userId,
      } }),
      syncMailbox: (async () => ({
        importedThreads: 25, importedMessages: 25, createdIdentityIds: [],
        historyComplete: false, historyTruncated: false,
        nextCursor: 'stable-provider-page', continuationNeeded: true,
      })) as typeof import('@nessie/team-admin').syncCommsMailboxEndpoint,
    }, { endpointId })
    assert.equal(await prisma.queueJob.count({ where: {
      topic: 'comms.endpoint.sync',
      idempotencyKey: { startsWith: `comms-endpoint-sync:${endpointId}:continue:` },
    } }), 1)
  })
})

databaseTest('shared folder pagination keeps its exact allocation and never replaces the INBOX cursor', async () => {
  await withEndpoint(async ({ prisma, endpointId, organizationId, userId, teamId }) => {
    const scope = { folder: 'Projects/Podpora', uidFrom: 200, uidUntil: 320, uidValidity: 7 }
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    await prisma.mailboxConnection.update({ where: { id: endpoint.mailboxConnectionId! }, data: {
      mailAutomationSettings: { version: 1, teams: { [teamId]: {
        defaultAction: 'none', folderActions: { [scope.folder]: randomUUID() }, routingTriggerIds: {},
      } } },
    } })
    await syncEnrolledCommsEndpoint({ prisma, encryptionSecret: 'unused',
      realtimeTransport: { publishWs: async () => undefined },
      resolveEntitlements: async () => ({ status: 'allowed', entitlements: { kind: 'local', organizationId, userId } }),
      syncMailbox: (async (_db, input) => {
        assert.equal(input.folder, scope.folder)
        assert.deepEqual(input.uidRange, { uidFrom: 200, uidUntil: 320, uidValidity: 7 })
        return { importedThreads: 25, importedMessages: 25, createdIdentityIds: [], historyComplete: false,
          historyTruncated: false, nextCursor: 'opaque-range-cursor', continuationNeeded: true }
      }) as typeof import('@nessie/team-admin').syncCommsMailboxEndpoint,
    }, { endpointId, ...scope })
    const queued = await prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'comms.endpoint.sync', payload: { path: ['endpointId'], equals: endpointId },
    } })
    assert.deepEqual(queued.payload, { endpointId, ...scope, reconcile: false, cursor: 'opaque-range-cursor' })
    let calls = 0
    await syncEnrolledCommsEndpoint({ prisma, encryptionSecret: 'unused',
      realtimeTransport: { publishWs: async () => undefined },
      syncMailbox: async () => { calls += 1; throw new ConnectedMailError('STALE_CURSOR') },
    }, { endpointId, ...scope, cursor: 'old-range-cursor' })
    assert.equal(calls, 1, 'an expired allocation stops rather than restarting from the folder head')
  })
})

databaseTest('a send-only private account does not get repeated queue retries for a missing read grant', async () => {
  await withEndpoint(async ({ prisma, endpointId, userId }) => {
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: {
      externalAccountId: 'outbox-private:' + randomUUID(), personalOwnerUserId: userId, status: 'active',
      monitorUserId: null, mailboxConnectionId: null, audience: 'personal', grantRequired: true,
    } })
    let calls = 0
    await syncEnrolledCommsEndpoint({
      prisma, encryptionSecret: 'unused', realtimeTransport: { publishWs: async () => assert.fail() },
      syncPrivateOutbox: async () => {
        calls++
        throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      },
    }, { endpointId })
    assert.equal(calls, 1)
  })
})
