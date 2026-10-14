import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  listOrganizationPresence,
  markConnected,
  recordHeartbeat,
  setManualState,
  touch,
} from '../src/services/presence.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** One person in one organisation, removed afterwards. */
const withPerson = async (
  run: (input: { prisma: PrismaClient; organizationId: string; userId: string }) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Presence ${randomUUID()}` } })
  const user = await prisma.user.create({
    data: { email: `presence-${randomUUID()}@example.test`, displayName: 'Presence Person' },
  })
  try {
    await run({ prisma, organizationId: organization.id, userId: user.id })
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
}

const MINUTE = 60_000

databaseTest('a state starts at the write that changed it and only there', async () => {
  await withPerson(async ({ prisma, organizationId, userId }) => {
    const row = () => prisma.userTeamPresence.findFirstOrThrow({ where: { userId } })
    // Rewind the row as if time had passed since its last write.
    const age = (fields: { lastSeenAt?: Date; lastActiveAt?: Date; stateSince?: Date }) =>
      prisma.userTeamPresence.update({
        where: { userId_teamId: { userId, teamId: NO_SELECTED_TEAM_ID } }, data: fields,
      })
    const longAgo = new Date(Date.now() - 60 * MINUTE)

    await recordHeartbeat(prisma, userId, organizationId, true)
    const online = (await row()).stateSince
    assert.ok(online, 'the first heartbeat starts a state')

    // Another active heartbeat while online changes nothing.
    await age({ stateSince: longAgo })
    await recordHeartbeat(prisma, userId, organizationId, true)
    assert.equal((await row()).stateSince?.getTime(), longAgo.getTime())

    // Idle for ten minutes: an inactive heartbeat stays away; activity is a change.
    await age({ lastActiveAt: new Date(Date.now() - 10 * MINUTE), stateSince: longAgo })
    await recordHeartbeat(prisma, userId, organizationId, false)
    assert.equal((await row()).stateSince?.getTime(), longAgo.getTime())
    const [away] = await listOrganizationPresence(prisma, organizationId)
    assert.equal(away?.state, 'away')
    assert.ok(away?.since && Date.parse(away.since) > longAgo.getTime(), 'away began when activity aged out')
    await recordHeartbeat(prisma, userId, organizationId, true)
    assert.ok(((await row()).stateSince?.getTime() ?? 0) > longAgo.getTime(), 'returning activity starts online')

    // A stale heartbeat was offline: the stream's keepalive or a connect brings the person back.
    const lastSeen = new Date(Date.now() - 5 * MINUTE)
    await age({ lastSeenAt: lastSeen, stateSince: longAgo })
    const [offline] = await listOrganizationPresence(prisma, organizationId)
    assert.equal(offline?.state, 'offline')
    assert.equal(offline?.since, lastSeen.toISOString(), 'offline reads from when the person was last seen')
    await touch(prisma, userId)
    assert.ok(((await row()).stateSince?.getTime() ?? 0) > longAgo.getTime(), 'a keepalive after a lapse starts a state')
    await age({ lastSeenAt: new Date(Date.now() - 5 * MINUTE), stateSince: longAgo })
    await markConnected(prisma, userId, organizationId)
    assert.ok(((await row()).stateSince?.getTime() ?? 0) > longAgo.getTime(), 'a connect after a lapse starts a state')

    // A status the person sets starts its own since; setting it again does not.
    await age({ stateSince: longAgo })
    await setManualState(prisma, userId, organizationId, 'away')
    const setAway = (await row()).stateSince
    assert.ok((setAway?.getTime() ?? 0) > longAgo.getTime())
    await age({ stateSince: longAgo })
    await setManualState(prisma, userId, organizationId, 'away')
    assert.equal((await row()).stateSince?.getTime(), longAgo.getTime())
    await setManualState(prisma, userId, organizationId, null)
    assert.ok(((await row()).stateSince?.getTime() ?? 0) > longAgo.getTime(), 'clearing a status is a change')
  })
})

databaseTest('a keepalive never creates a row and an absent person has no since', async () => {
  await withPerson(async ({ prisma, organizationId, userId }) => {
    await touch(prisma, userId)
    assert.equal(await prisma.userTeamPresence.count({ where: { userId } }), 0)
    assert.deepEqual(await listOrganizationPresence(prisma, organizationId), [])
  })
})
